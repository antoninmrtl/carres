// Carrés — habitudes en grille + repas photo → kcal
// Toutes les données restent dans le localStorage de l'appareil.

const COLORS = ["#16a34a", "#2563eb", "#7c3aed", "#ea580c", "#db2777", "#0d9488"];
const STORE_KEY = "carres-v1";
const MODEL = "claude-opus-5-5";

// ---------- état ----------
const state = load();
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY));
    if (s) return { habits: [], meals: [], favorites: [], chores: [], settings: {}, ...s };
  } catch {}
  return {
    habits: [{ id: uid(), name: "Boire 1,5 L d'eau", color: COLORS[1], done: {} }],
    meals: [],
    favorites: [],
    chores: [],
    settings: { apiKey: "", kcalGoal: 2200 },
  };
}
window.addEventListener("storage", (e) => {
  if (e.key !== STORE_KEY || !e.newValue) return;
  try { Object.assign(state, load()); render(); } catch {}
});
function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  catch { toast("Stockage plein : exporte puis supprime de vieux repas"); }
}
function uid() { return Math.random().toString(36).slice(2, 10); }

// ---------- dates ----------
const pad = (n) => String(n).padStart(2, "0");
const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => key(new Date());
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }

// Grille façon GitHub : colonnes = semaines (lundi en haut), la plus récente à droite.
function gridDays(weeks) {
  const now = new Date(); now.setHours(12, 0, 0, 0);
  const dow = (now.getDay() + 6) % 7; // 0 = lundi
  const start = addDays(now, -dow - (weeks - 1) * 7);
  const days = [];
  for (let i = 0; i < weeks * 7; i++) {
    const d = addDays(start, i);
    days.push({ key: key(d), future: d > now });
  }
  return days;
}
function weeksThatFit(el) {
  const w = el.clientWidth || 320;
  return Math.max(10, Math.min(26, Math.floor((w + 3) / 16)));
}

// ---------- UI utilitaires ----------
const $ = (s) => document.querySelector(s);
// Icônes Lucide : <i data-lucide="nom"> est remplacé par le SVG au rendu.
const ic = (name, cls = "") => `<i data-lucide="${name}"${cls ? ` class="${cls}"` : ""}></i>`;
function icons() { window.lucide?.createIcons(); }

function toast(msg, icon = "check", undo = null) {
  const t = $("#toast");
  t.innerHTML = ic(icon) + `<span>${esc(msg)}</span>` + (undo ? `<button class="undo" type="button">Annuler</button>` : "");
  icons(); t.classList.add("show"); t.classList.toggle("has-undo", !!undo);
  if (undo) t.querySelector(".undo").onclick = () => { undo(); t.classList.remove("show"); };
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), undo ? 5000 : 2200);
}
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}

// ---------- onglets ----------
document.querySelectorAll("nav button").forEach((b) =>
  b.addEventListener("click", () => {
    if (!closeAnalysisIfOpen()) return;
    document.querySelectorAll("nav button").forEach((x) => x.classList.toggle("active", x === b));
    ["habits", "food", "chores", "fast", "coach", "settings"].forEach((t) => $(`#tab-${t}`).classList.toggle("hidden", t !== b.dataset.tab));
    document.documentElement.dataset.tab = b.dataset.tab; // teinte du haut propre à chaque onglet (style Apple)
    document.getElementById("compact-bar").classList.remove("show"); updateStatusTint();
    window.scrollTo(0, 0);
    render();
  })
);

// ---------- HABITUDES ----------
// Règle de série, en une phrase : un jour manqué par semaine ne casse pas la série ; deux jours de suite, si.
const GRACE_GAP = 6; // au moins 6 jours faits entre deux jours « pardonnés »
function streakInfo(done) {
  const now = new Date();
  let d = done[key(now)] ? now : addDays(now, -1); // aujourd'hui n'est pas fini : il ne casse rien
  let n = 0, lastGapAt = null, atRisk = false;
  for (let guard = 0; guard < 5000; guard++) {
    if (done[key(d)]) { n++; d = addDays(d, -1); continue; }
    const prevDone = done[key(addDays(d, -1))];
    if (prevDone && (lastGapAt === null || n - lastGapAt >= GRACE_GAP)) {
      if (n === 0) atRisk = true;           // c'est hier qui manque : coche aujourd'hui pour garder la série
      lastGapAt = n; d = addDays(d, -1); continue;
    }
    break;
  }
  return { n, atRisk: atRisk && n > 0 };
}
function recordOf(done, current) {
  const keys = Object.keys(done).sort();
  let best = current;
  if (!keys.length) return best;
  let d = new Date(keys[0] + "T12:00"), cur = 0, sinceGap = Infinity;
  const t = today();
  while (key(d) <= t) {
    const k = key(d);
    if (done[k]) { cur++; sinceGap++; best = Math.max(best, cur); }
    else if (k !== t) {
      if (cur > 0 && done[key(addDays(d, 1))] && sinceGap >= GRACE_GAP) sinceGap = 0; // jour pardonné
      else { cur = 0; sinceGap = Infinity; }
    }
    d = addDays(d, 1);
  }
  return best;
}
const frDay = (k) => new Date(k + "T12:00").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
const MILESTONES = [3, 7, 14, 21, 30, 50, 75, 100, 150, 200, 365];

// Habitude automatique : cochée les jours où au moins un repas est noté (rien à stocker)
const MEAL_HABIT = { id: "auto-meals", name: "Noter mes repas", color: "#ea580c", auto: true };
function mealHabitOn() { return state.settings.mealHabit !== false; }
function allHabits() {
  if (!mealHabitOn()) return state.habits;
  const done = {};
  for (const m of state.meals) done[m.day] = 1;
  return [...state.habits, { ...MEAL_HABIT, done }];
}

// État d'affichage (non sauvegardé) : rattrapage fait, semaine ouverte, carte dépliée
const ui = { caught: new Set(), week: new Set(), open: new Set() };
const findHabit = (id) => state.habits.find((x) => x.id === id); // toujours l'objet à jour (un autre onglet peut avoir rechargé les données)

// Anneau de progression du jour (remplace le badge « x / N »), animé
function renderDayRing(done, total) {
  const box = $("#day-ring");
  box.classList.toggle("hidden", !total);
  if (!total) return;
  const C = 2 * Math.PI * 18, full = done === total;
  if (!box.querySelector("svg.ring-svg")) box.innerHTML = `<svg class="ring-svg" viewBox="0 0 44 44" width="44" height="44" aria-hidden="true">
      <circle cx="22" cy="22" r="18" fill="none" stroke="var(--empty)" stroke-width="5"/>
      <circle class="ring-arc" cx="22" cy="22" r="18" fill="none" stroke-width="5" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C}" transform="rotate(-90 22 22)"/>
    </svg><span></span>`;
  const arc = box.querySelector(".ring-arc");
  requestAnimationFrame(() => { arc.style.strokeDashoffset = C * (1 - done / total); arc.style.stroke = full ? "#16a34a" : "var(--sys-blue, #2563eb)"; });
  box.querySelector("span").innerHTML = full ? ic("check") : `${done}/${total}`;
  box.setAttribute("aria-label", `${done} sur ${total} habitudes faites aujourd'hui`);
}

function renderHabits(popKey) {
  const keepY = window.scrollY;
  const focusEl = document.activeElement;
  const focusId = focusEl?.closest?.(".habit-card")?.dataset.id;
  const focusSel = focusEl?.classList?.contains("check") ? ".check" : focusEl?.classList?.contains("sq") ? ".grid .sq[tabindex='0']" : null;
  const list = $("#habit-list");
  const t = today(), y = key(addDays(new Date(), -1));
  const habits = allHabits();
  const doneToday = habits.filter((h) => h.done[t]).length;
  const label = new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
  $("#today-label").textContent = label.charAt(0).toUpperCase() + label.slice(1);
  renderDayRing(doneToday, habits.length);
  const remaining = habits.length - doneToday;
  $("#habit-left").textContent = remaining === 1 ? "Plus qu'une !" : remaining ? `${remaining} à faire` : "Journée complète";
  $("#check-all").classList.toggle("hidden", state.habits.filter((h) => !h.done[t]).length < 2);
  // Vue liste compacte : choisie par l'utilisateur, sinon automatique à partir de 5 habitudes
  const compact = state.settings.habitView ? state.settings.habitView === "list" : habits.length >= 5;
  if (compact && !state.settings.habitView && !state.settings.listHint) {
    state.settings.listHint = true; save();
    setTimeout(() => toast("Vue liste activée pour voir toutes tes habitudes · « Grilles » pour revenir", "rows-3"), 400);
  }
  $("#view-toggle").innerHTML = ic(compact ? "layout-grid" : "rows-3") + (compact ? "Grilles" : "Liste");
  $("#view-toggle").setAttribute("aria-label", compact ? "Afficher les grandes grilles" : "Afficher en liste compacte");
  $("#habit-bar").classList.toggle("hidden", !habits.length);
  $("#streak-rule").classList.toggle("hidden", !habits.length);
  list.innerHTML = habits.length ? "" : `<div class="card empty">Ajoute ta première habitude pour commencer à remplir des carrés.</div>`;
  // Les séries « à sauver aujourd'hui » passent en tête ; sinon l'ordre choisi dans Réglages
  const ordered = habits.map((x, i) => ({ x, i, risk: !x.done[t] && streakInfo(x.done).atRisk })).sort((p, q) => (q.risk - p.risk) || (p.i - q.i)).map((o) => o.x);
  for (const h of ordered) {
    const card = document.createElement("div");
    card.dataset.id = h.id;
    const expanded = !compact || ui.open.has(h.id);
    card.className = "card habit-card" + (compact ? " compact" : "");
    const { n, atRisk } = streakInfo(h.done);
    const rec = recordOf(h.done, n);
    const total = Object.keys(h.done).length;
    const jours = (k) => `<b>${k}</b>&nbsp;jour${k > 1 ? "s" : ""}`;
    let meta;
    if (atRisk) meta = `<span class="at-risk">${ic("flame")}${jours(n)} · à sauver aujourd'hui</span>`;
    else if (n) meta = `${ic("flame")}${jours(n)} d'affilée${rec > n ? ` · record ${rec}` : n >= 7 ? " · ton record" : ""}`;
    else if (rec >= 3) meta = `<span class="restart">${ic("rotate-ccw")}Reprends · record : ${rec}&nbsp;jours</span>`;
    else meta = `Commence ta série aujourd'hui${total ? ` · ${total} carré${total > 1 ? "s" : ""}` : ""}`;
    // Rattrapage : « J'ai fait hier » si la série est à sauver (reste affiché « Hier coché » après, sans saut) ;
    // sinon « Rattraper un jour » s'il manque des jours dans la semaine écoulée
    let pill = "";
    if (!h.auto && total) {
      if (atRisk || ui.caught.has(h.id)) pill = h.done[y]
        ? `<button class="pill catch-up done" type="button" aria-pressed="true">${ic("check")}Hier coché</button>`
        : `<button class="pill catch-up" type="button">${ic("undo-2")}J'ai fait hier</button>`;
      else if (ui.week.has(h.id) || (!n && [1, 2, 3, 4, 5, 6].some((i) => h.done[key(addDays(new Date(), -i))]))) // série cassée mais faite cette semaine
        pill = `<button class="pill week-btn" type="button" aria-expanded="${ui.week.has(h.id)}">${ic(ui.week.has(h.id) ? "chevron-up" : "calendar-days")}${ui.week.has(h.id) ? "Fermer" : "Rattraper un jour"}</button>`;
    }
    const week = ui.week.has(h.id) && !h.auto ? `<div class="week" role="group" aria-label="Les 7 derniers jours">${[6, 5, 4, 3, 2, 1, 0].map((i) => {
      const d = addDays(new Date(), -i), k = key(d), on = !!h.done[k];
      return `<button type="button" class="wday" data-k="${k}" aria-pressed="${on}" aria-label="${frDay(k)}" style="${on ? `background:${h.color};color:#fff` : ""}"><span>${d.toLocaleDateString("fr-FR", { weekday: "short" }).replace(".", "")}</span><b>${d.getDate()}</b></button>`;
    }).join("")}</div>` : "";
    const btn = h.auto
      ? `<button class="check auto ${h.done[t] ? "on" : ""}" style="${h.done[t] ? `background:${h.color}` : ""}" aria-label="Ajouter un repas">${ic(h.done[t] ? "check" : "utensils")}</button>`
      : `<button class="check ${h.done[t] ? "on" : ""}" style="${h.done[t] ? `background:${h.color}` : ""}" aria-label="${esc(h.name)} : fait aujourd'hui" aria-pressed="${!!h.done[t]}">${ic("check")}</button>`;
    card.innerHTML = `
      <div class="row">
        <div class="grow">
          <div class="name">${esc(h.name)}${h.auto ? '<span class="auto-tag">auto</span>' : ""}</div>
          <div class="meta">${meta}</div>
          ${pill}
        </div>
        ${compact ? `<button class="btn btn-ghost btn-icon expand" type="button" aria-expanded="${expanded}" aria-label="${expanded ? "Replier" : "Déplier"} l'historique de ${esc(h.name)}">${ic("chevron-down")}</button>` : ""}
        ${btn}
      </div>
      ${week}
      <div class="grid${expanded ? "" : " mini"}" role="group" aria-label="Historique de ${esc(h.name)}"></div>`;
    list.appendChild(card);
    const grid = card.querySelector(".grid");
    const days = expanded ? gridDays(weeksThatFit(grid)) : [...Array(14)].map((_, i) => ({ key: key(addDays(new Date(), i - 13)), future: false }));
    let lastSq = null;
    for (const d of days) {
      const sq = document.createElement("div");
      sq.className = "sq";
      if (d.future) { sq.style.visibility = "hidden"; grid.appendChild(sq); continue; }
      if (h.done[d.key]) sq.style.background = h.color;
      if (d.key === t) sq.classList.add("today");
      if (d.key === t && popKey === h.id) sq.classList.add("pop");
      sq.setAttribute("role", "button"); sq.tabIndex = -1;
      sq.setAttribute("aria-label", `${frDay(d.key)} : ${h.done[d.key] ? "fait" : "pas fait"}`);
      sq.setAttribute("aria-pressed", String(!!h.done[d.key]));
      const act = () => h.auto ? toast(`${frDay(d.key)} : ${h.done[d.key] ? "repas notés" : "aucun repas noté"}`, "utensils") : toggle(h.id, d.key);
      sq.addEventListener("click", (e) => { e.stopPropagation(); act(); });
      sq.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); act(); } });
      grid.appendChild(sq); lastSq = sq;
    }
    if (lastSq) lastSq.tabIndex = 0; // la grille est atteignable au clavier / avec VoiceOver
    grid.scrollLeft = grid.scrollWidth;
    // Actions
    if (h.auto) card.querySelector(".check").addEventListener("click", (e) => { e.stopPropagation(); closeAnalysisIfOpen(); $('nav button[data-tab="food"]').click(); $("#manual-btn").click(); });
    else card.querySelector(".check").addEventListener("click", (e) => {
      e.stopPropagation();
      // Écran dessiné avant minuit : ne jamais décocher hier par erreur, on coche le vrai jour
      if (today() !== t) { renderHabits(); toggle(h.id, today()); return; }
      toggle(h.id, t);
    });
    card.querySelector(".catch-up")?.addEventListener("click", (e) => { e.stopPropagation(); ui.caught.add(h.id); toggle(h.id, y); });
    card.querySelector(".week-btn")?.addEventListener("click", (e) => { e.stopPropagation(); ui.week.has(h.id) ? ui.week.delete(h.id) : ui.week.add(h.id); renderHabits(); });
    card.querySelectorAll(".wday").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); toggle(h.id, b.dataset.k); }));
    // Vue liste : toucher la carte (ou le chevron) déplie / replie sa grande grille
    const flip = () => { ui.open.has(h.id) ? ui.open.delete(h.id) : ui.open.add(h.id); renderHabits(); };
    card.querySelector(".expand")?.addEventListener("click", (e) => { e.stopPropagation(); flip(); });
    if (compact) card.addEventListener("click", (e) => { if (!e.target.closest("button") && !e.target.classList.contains("sq")) flip(); });
  }
  icons();
  if (keepY) window.scrollTo(0, keepY);
  if (focusId && focusSel) list.querySelector(`.habit-card[data-id="${focusId}"] ${focusSel}`)?.focus({ preventScroll: true });
}
function celebrateIfPerfect(undo = null) {
  const t = today();
  const habits = allHabits();
  if (habits.length && habits.every((x) => x.done[t])) {
    toast("Toutes les habitudes du jour sont faites", "party-popper", undo);
    // Confettis discrets (github.com/catdad/canvas-confetti, licence ISC)
    window.confetti?.({ particleCount: 90, spread: 70, origin: { y: 0.75 }, colors: habits.map((x) => x.color), disableForReducedMotion: true });
    return true;
  }
  return false;
}
function toggle(id, k) {
  const h = findHabit(id);
  if (!h) return;
  const before = streakInfo(h.done), recBefore = recordOf(h.done, before.n);
  const was = !!h.done[k];
  if (was) delete h.done[k];
  else { h.done[k] = 1; navigator.vibrate?.(15); }
  save();
  renderHabits(!was && k === today() ? id : null);
  const undo = () => { const x = findHabit(id); if (!x) return; if (was) x.done[k] = 1; else delete x.done[k]; save(); renderHabits(); };
  if (!was && k === today() && celebrateIfPerfect(undo)) return;
  // Petite récompense aux étapes clés (3, 7, 14, 30… jours) et au nouveau record — pas à chaque coche
  if (!was) {
    const after = streakInfo(h.done).n;
    const newRecord = after > recBefore && recBefore >= 3;
    const milestone = MILESTONES.includes(after);
    if (after > before.n && (newRecord || milestone)) {
      const when = k === today() ? "" : k === key(addDays(new Date(), -1)) ? "hier coché · " : `${frDay(k)} coché · `;
      const msg = milestone && newRecord ? `${after} jours d'affilée, nouveau record !` : newRecord ? `nouveau record : ${after} jours !` : `${after} jours d'affilée !`;
      toast(`${h.name} · ${when}${msg}`, newRecord ? "trophy" : "flame", undo);
      if (k === today()) window.confetti?.({ particleCount: 45, spread: 55, origin: { y: 0.6 }, colors: [h.color], disableForReducedMotion: true });
      return;
    }
  }
  // Rattrapage ou décochage : on dit quel jour, avec « Annuler »
  if (k !== today() || was) {
    const when = k === today() ? "aujourd'hui" : k === key(addDays(new Date(), -1)) ? "hier" : frDay(k);
    toast(`${h.name} : ${when} ${was ? "décoché" : "coché"}`, was ? "x" : "check", undo);
  }
}
$("#check-all").onclick = () => {
  const t = today();
  const ids = state.habits.filter((h) => !h.done[t]).map((h) => h.id);
  for (const id of ids) findHabit(id).done[t] = 1;
  save(); renderHabits();
  navigator.vibrate?.(20);
  const undo = () => { for (const id of ids) { const x = findHabit(id); if (x) delete x.done[t]; } save(); renderHabits(); };
  if (!celebrateIfPerfect(undo)) toast(`${ids.length} habitudes cochées`, "check-check", undo);
};
$("#view-toggle").onclick = () => {
  const compactNow = state.settings.habitView ? state.settings.habitView === "list" : allHabits().length >= 5;
  state.settings.habitView = compactNow ? "grid" : "list";
  ui.open.clear(); save(); renderHabits();
};

const COLOR_NAMES = ["Vert", "Bleu", "Violet", "Orange", "Rose", "Turquoise"];
let pickedColor = COLORS[0];
function renderSwatches() {
  const box = $("#swatches"); box.innerHTML = "";
  COLORS.forEach((c) => {
    const s = document.createElement("button");
    s.type = "button"; s.className = "swatch"; s.style.border = "0";
    s.style.background = c;
    s.setAttribute("aria-label", COLOR_NAMES[COLORS.indexOf(c)] || "Couleur");
    s.setAttribute("aria-pressed", String(c === pickedColor));
    s.innerHTML = c === pickedColor ? ic("check") : "";
    s.onclick = () => { pickedColor = c; renderSwatches(); };
    box.appendChild(s);
  });
  icons();
}
$("#add-habit-btn").onclick = () => {
  pickedColor = COLORS[state.habits.length % COLORS.length];
  renderSwatches();
  $("#habit-form").classList.remove("hidden");
  $("#add-habit-btn").classList.add("hidden");
  $("#habit-name").focus();
  $("#habit-form").scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
};
$("#habit-cancel").onclick = closeHabitForm;
function closeHabitForm() {
  $("#habit-form").classList.add("hidden");
  $("#add-habit-btn").classList.remove("hidden");
  $("#habit-name").value = "";
  $("#habit-err")?.classList.add("hidden"); $("#habit-name").removeAttribute("aria-invalid");
}
$("#habit-save").onclick = () => {
  const name = $("#habit-name").value.trim();
  if (!name) {
    let err = $("#habit-err");
    if (!err) {
      err = document.createElement("div"); err.id = "habit-err"; err.className = "field-err"; err.setAttribute("role", "alert");
      err.textContent = "Donne un nom à ton habitude."; $("#habit-name").after(err);
    }
    err.classList.remove("hidden"); $("#habit-name").setAttribute("aria-invalid", "true");
    return $("#habit-name").focus();
  }
  $("#habit-err")?.classList.add("hidden"); $("#habit-name").removeAttribute("aria-invalid");
  state.habits.push({ id: uid(), name, color: pickedColor, done: {} });
  save(); closeHabitForm(); renderHabits();
};
$("#habit-name").addEventListener("input", () => { $("#habit-err")?.classList.add("hidden"); $("#habit-name").removeAttribute("aria-invalid"); });
$("#habit-name").addEventListener("keydown", (e) => { if (e.key === "Enter") $("#habit-save").click(); });

// ---------- TÂCHES (choses ponctuelles : machine, draps, poubelles…) ----------
// Une tâche : { id, name, every (jours ; 0 = une seule fois), last (date faite), due (date visée si « une fois »), icon, prev }
const CHORE_ICONS = {
  "washing-machine": "#30b0c7", "bed-double": "#5856d6", "trash-2": "#00a7a0", "shopping-cart": "#ff9500",
  "sprout": "#34c759", "sparkles": "#af52de", "shirt": "#007aff", "bath": "#32ade6",
  "car": "#ff3b30", "scissors": "#ff2d55", "paw-print": "#a2845e", "calendar-check": "#30b0c7",
};
const CHORE_GUESS = [
  [/machine|linge|lessive/, "washing-machine"], [/drap|lit\b/, "bed-double"], [/poubelle|ordure|tri\b|verre/, "trash-2"],
  [/course|march[eé]|supermarch/, "shopping-cart"], [/plante|arros|jardin/, "sprout"], [/m[eé]nage|aspir|serpill|nettoy|poussi|vitre/, "sparkles"],
  [/repass|v[eê]tement|habit/, "shirt"], [/bain|douche|salle de bain|wc|toilette/, "bath"], [/voiture|plein|essence|pneu/, "car"],
  [/cheveu|coiff|ongle/, "scissors"], [/chat|chien|liti[eè]re|animal/, "paw-print"],
];
const CHORE_ICON_NAMES = {
  "washing-machine": "machine à laver", "bed-double": "lit", "trash-2": "poubelle", "shopping-cart": "courses", "sprout": "plante",
  "sparkles": "ménage", "shirt": "vêtement", "bath": "salle de bain", "car": "voiture", "scissors": "ciseaux", "paw-print": "animal", "calendar-check": "calendrier",
};
const guessIcon = (name) => (CHORE_GUESS.find(([re]) => re.test(norm(name))) || [, "calendar-check"])[1];
const CHORE_EVERY = [[0, "Une fois"], [2, "2 jours"], [3, "3 jours"], [7, "1 semaine"], [14, "2 semaines"], [30, "1 mois"], ["custom", "Autre"]];
const CHORE_SUGGEST = [
  ["Faire une machine", 7], ["Changer les draps", 14], ["Sortir les poubelles", 3], ["Arroser les plantes", 4],
  ["Faire les courses", 7], ["Passer l'aspirateur", 7], ["Nettoyer la salle de bain", 14],
];
const dayDiff = (a, b) => Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 864e5); // b - a, en jours
const plusDays = (k, n) => key(addDays(new Date(k + "T12:00:00"), n));
function everyLabel(n) {
  if (!n) return "une fois";
  if (n === 1) return "tous les jours";
  if (n === 7) return "toutes les semaines";
  if (n === 30) return "tous les mois";
  if (n % 7 === 0) return `toutes les ${n / 7} semaines`;
  return `tous les ${n} jours`;
}
// Historique : dates où la tâche a été faite (100 max). Les anciennes tâches n'ont que « last » : il compte pour 1.
const choreHist = (c) => (c.history ||= c.last ? [c.last] : []);
function addHist(c, k) { const hs = choreHist(c); if (!hs.includes(k)) { hs.push(k); hs.sort(); if (hs.length > 100) hs.splice(0, hs.length - 100); } }
const delHist = (c, k) => { c.history = choreHist(c).filter((x) => x !== k); };
// Série « à l'heure » : fois d'affilée où l'écart entre deux passages n'a pas dépassé la fréquence (+ 30 % de marge)
function choreStreak(c) {
  const hs = choreHist(c); if (!c.every || !hs.length) return 0;
  const tol = c.every + Math.max(1, Math.round(c.every * 0.3));
  if (dayDiff(hs[hs.length - 1], today()) > tol) return 0; // en retard au-delà de la marge : série cassée
  let n = 1;
  for (let i = hs.length - 1; i > 0 && dayDiff(hs[i - 1], hs[i]) <= tol; i--) n++;
  return n;
}
function choreInfo(c) {
  const t = today();
  let next = c.every ? (c.last ? plusDays(c.last, c.every) : t) : (c.due || t);
  if (c.snooze && c.snooze > next) next = c.snooze; // reportée
  const left = dayDiff(t, next);
  const doneToday = c.every > 0 && c.last === t;
  const snoozed = !!(c.snooze && c.snooze >= t && next === c.snooze);
  const progress = c.every && c.last ? Math.min(1, Math.max(0, dayDiff(c.last, t) / c.every)) : c.every ? 1 : 0;
  return { next, left, doneToday, progress: snoozed ? Math.min(progress, 0.95) : progress, snoozed };
}
const choreTodo = () => state.chores.filter((c) => { const i = choreInfo(c); return i.left <= 0 && !i.doneToday; });
function updateChoresBadge() {
  const n = choreTodo().length;
  const b = $("#chores-badge");
  b.textContent = n > 9 ? "9+" : n; b.classList.toggle("hidden", !n);
  b.parentElement.setAttribute("aria-label", n ? `Tâches, ${n} à faire` : "Tâches");
}
function renderChores() {
  updateChoresBadge();
  const list = $("#chore-list");
  const items = state.chores.map((c) => ({ c, i: choreInfo(c) }))
    .sort((p, q) => (p.i.doneToday - q.i.doneToday) || (p.i.left - q.i.left) || p.c.name.localeCompare(q.c.name, "fr"));
  const todo = items.filter((x) => x.i.left <= 0 && !x.i.doneToday).length;
  $("#chores-label").textContent = !state.chores.length ? "Machine, draps, poubelles…" : todo ? `${todo} à faire aujourd'hui` : "Tout est à jour";
  list.innerHTML = "";
  if (!state.chores.length) list.innerHTML = `<div class="card chores-empty">${ic("list-checks")}<div>Ajoute les choses à faire de temps en temps.<br>L'app te dira quand c'est le moment.</div></div>`;
  const groups = [
    ["À faire", (x) => x.i.left <= 0 && !x.i.doneToday],
    ["Cette semaine", (x) => x.i.left >= 1 && x.i.left <= 7 && !x.i.doneToday],
    ["Plus tard", (x) => x.i.left > 7 && !x.i.doneToday],
    ["Fait aujourd'hui", (x) => x.i.doneToday],
  ];
  for (const [title, test] of groups) {
    const rows = items.filter(test);
    if (!rows.length) continue;
    const h = document.createElement("div"); h.className = "chore-group"; h.textContent = title; list.appendChild(h);
    const card = document.createElement("div"); card.className = "card chore-card"; list.appendChild(card);
    for (const { c, i } of rows) card.appendChild(choreRow(c, i));
  }
  // Suggestions en un appui : d'abord tes anciennes tâches (supprimées ou « une fois » terminées), puis des idées courantes
  const have = new Set(state.chores.map((c) => norm(c.name)));
  const back = (state.choreArchive || []).filter((a) => !have.has(norm(a.name))).slice(0, 6);
  const backNames = new Set(back.map((a) => norm(a.name)));
  const ideas = state.chores.length < 4
    ? CHORE_SUGGEST.filter(([n]) => !have.has(norm(n)) && !backNames.has(norm(n))).slice(0, 6).map(([name, every]) => ({ name, every, icon: guessIcon(name) }))
    : [];
  const chipRow = (title, list, kind) => list.length ? `<div class="suggest-title">${title}</div><div class="suggest">${list.map((a, k) =>
    `<button class="chip" type="button" data-kind="${kind}" data-k="${k}" aria-label="Ajouter ${esc(a.name)}, ${everyLabel(a.every)}">${ic(a.icon in CHORE_ICONS ? a.icon : "calendar-check")}${esc(a.name)}</button>`).join("")}</div>` : "";
  $("#chore-suggest").innerHTML = chipRow("À reprendre", back, "back") + chipRow("Idées", ideas, "idea");
  $("#chore-suggest").querySelectorAll(".chip").forEach((b) => b.addEventListener("click", () => {
    const a = (b.dataset.kind === "back" ? back : ideas)[b.dataset.k];
    const c = { id: uid(), name: a.name, every: a.every, last: null, due: null, icon: a.icon };
    state.chores.push(c); save(); renderChores();
    toast(`« ${a.name} » ajoutée · ${everyLabel(a.every)}`, "plus", () => { state.chores = state.chores.filter((x) => x.id !== c.id); save(); renderChores(); });
  }));
  icons();
}
function choreRow(c, i) {
  const row = document.createElement("div");
  row.className = "chore"; row.dataset.id = c.id;
  const color = CHORE_ICONS[c.icon] || "#30b0c7";
  row.style.setProperty("--tile", i.left < 0 && !i.doneToday ? "#ff3b30" : color);
  const when = i.doneToday ? `Fait · prochaine fois ${i.next === plusDays(today(), 1) ? "demain" : `dans ${c.every} jours`}`
    : i.left < 0 ? `En retard de ${-i.left} jour${i.left < -1 ? "s" : ""}`
    : i.left === 0 ? "À faire aujourd'hui" : i.left === 1 ? (i.snoozed ? "Reportée à demain" : "Demain")
    : i.left < 14 ? `Dans ${i.left} jours` : i.left < 60 ? `Dans ${Math.round(i.left / 7)} semaines`
    : i.left < 330 ? `Dans ${Math.round(i.left / 30)} mois` : "Dans 1 an";
  const cls = i.doneToday ? "" : i.left < 0 ? " late" : i.left === 0 ? " today" : "";
  // Fréquence courte, affichée seulement quand l'état n'est pas urgent (une seule ligne, même sur petit écran)
  const freq = !c.every ? "une fois" : c.every === 1 ? "chaque jour" : c.every === 7 ? "chaque semaine" : c.every === 30 ? "chaque mois" : `tous les ${c.every} j`;
  const meta = cls || i.doneToday ? when : `${when}<span class="chore-freq"> · ${freq}</span>`;
  const streak = choreStreak(c);
  const due = i.left <= 0 && !i.doneToday;
  row.innerHTML = `<span class="chore-tile" style="background:${color}" aria-hidden="true">${ic(c.icon in CHORE_ICONS ? c.icon : "calendar-check")}</span>
    <div class="chore-body">
    <button class="chore-main" type="button" aria-label="Modifier ${esc(c.name)}, ${when}, ${everyLabel(c.every)}${streak >= 2 ? `, série de ${streak}` : ""}">
      <div class="chore-name">${esc(c.name)}${streak >= 2 ? `<span class="chore-streak" aria-hidden="true">${ic("flame")}${streak}</span>` : ""}</div>
      <div class="chore-meta${cls}">${meta}</div>
      ${c.every && !i.doneToday ? `<div class="chore-bar" aria-hidden="true"><div style="width:${Math.round(i.progress * 100)}%"></div></div>` : ""}
    </button>
    ${due ? `<button class="pill chore-snooze" type="button" aria-label="Reporter ${esc(c.name)} à demain">${ic("clock")}Reporter à demain</button>` : ""}
    </div>
    <button class="check ${i.doneToday ? "on" : ""}" type="button" style="${i.doneToday ? `background:${color};border-color:${color}` : ""}"
      aria-pressed="${i.doneToday}" aria-label="${esc(c.name)} : ${i.doneToday ? "annuler, pas encore fait" : "fait aujourd'hui"}">${ic("check")}</button>`;
  row.querySelector(".chore-main").addEventListener("click", () => openChoreForm(c));
  row.querySelector(".check").addEventListener("click", () => toggleChore(c.id));
  row.querySelector(".chore-snooze")?.addEventListener("click", () => snoozeChore(c.id));
  return row;
}
// Mémoire des tâches retirées (supprimées ou « une fois » terminées) : elles reviennent dans « À reprendre »
function archiveChore(c) {
  const list = (state.choreArchive ||= []).filter((a) => norm(a.name) !== norm(c.name));
  list.unshift({ name: c.name, every: c.every, icon: c.icon, at: today() });
  state.choreArchive = list.slice(0, 12);
}
function unarchiveChore(c) { state.choreArchive = (state.choreArchive || []).filter((a) => norm(a.name) !== norm(c.name)); }
function toggleChore(id) {
  const c = state.chores.find((x) => x.id === id);
  if (!c) return;
  const t = today();
  if (!c.every) { // tâche unique : terminée = retirée (avec Annuler)
    const idx = state.chores.indexOf(c);
    state.chores.splice(idx, 1); archiveChore(c); save(); renderChores(); navigator.vibrate?.(15);
    toast(`« ${c.name} » terminée`, "check", () => { state.chores.splice(idx, 0, c); unarchiveChore(c); save(); renderChores(); });
    return choreCelebrate();
  }
  if (c.last === t) { // décocher : on revient à la date d'avant
    $("#toast").classList.remove("show");
    c.last = c.prev ?? null; delete c.prev; delHist(c, t); save(); renderChores();
    return;
  }
  const before = c.last, snoozeBefore = c.snooze;
  c.prev = c.last; c.last = t; delete c.snooze; addHist(c, t); save(); renderChores(); navigator.vibrate?.(15);
  const count = choreHist(c).length, streak = choreStreak(c);
  const extra = streak >= 3 ? `${streak} fois à l'heure d'affilée` : count >= 2 ? `${count}e fois` : "";
  toast(`${c.name} · ${extra ? extra + " · " : ""}à refaire ${c.every === 1 ? "demain" : `dans ${c.every} jours`}`, streak >= 3 ? "flame" : "check", () => {
    c.last = before; delete c.prev; delHist(c, t); if (snoozeBefore) c.snooze = snoozeBefore; save(); renderChores();
  });
  choreCelebrate();
}
function snoozeChore(id) {
  const c = state.chores.find((x) => x.id === id); if (!c) return;
  const before = { snooze: c.snooze, due: c.due }, tomorrow = plusDays(today(), 1);
  if (c.every) c.snooze = tomorrow; else c.due = tomorrow;
  save(); renderChores();
  toast(`« ${c.name} » reportée à demain`, "clock", () => { c.snooze = before.snooze; c.due = before.due; if (!c.snooze) delete c.snooze; save(); renderChores(); });
}
function choreCelebrate() {
  if (state.chores.length && !choreTodo().length && state.chores.some((c) => c.last === today() || !c.every))
    window.confetti?.({ particleCount: 40, spread: 60, origin: { y: 0.7 }, colors: ["#30b0c7", "#af52de", "#34c759"], disableForReducedMotion: true });
}

// --- formulaire (création / modification) ---
let choreEdit = null, choreEvery = 7, choreIcon = null;
function renderChoreEvery() {
  const presets = CHORE_EVERY.map(([v]) => v);
  const isCustom = !presets.includes(choreEvery);
  $("#chore-every").innerHTML = CHORE_EVERY.map(([v, l]) => {
    const on = v === "custom" ? isCustom : v === choreEvery;
    return `<button class="chip${on ? " on" : ""}" type="button" data-v="${v}" aria-pressed="${on}">${l}</button>`;
  }).join("");
  $("#chore-every-custom").classList.toggle("hidden", !isCustom);
  if (isCustom) $("#chore-every-n").value = choreEvery;
  const once = choreEvery === 0;
  $("#chore-last-label").textContent = once ? "Pour quand" : "Dernière fois";
  $("#chore-last-hint").textContent = once ? "Laisse vide pour aujourd'hui." : "Laisse vide si tu ne sais plus : elle sera à faire aujourd'hui.";
  const lastIn = $("#chore-last");
  if (once) { lastIn.min = today(); lastIn.removeAttribute("max"); } else { lastIn.max = today(); lastIn.removeAttribute("min"); }
}
function renderChoreIcons() {
  const name = $("#chore-name").value;
  const ico = choreIcon || guessIcon(name);
  $("#chore-icons").innerHTML = Object.keys(CHORE_ICONS).map((k) =>
    `<button type="button" data-i="${k}" class="${k === ico ? "on" : ""}" style="--tile:${CHORE_ICONS[k]}" aria-pressed="${k === ico}" aria-label="Icône ${CHORE_ICON_NAMES[k]}">${ic(k)}</button>`).join("");
  icons();
}
$("#chore-every").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  choreEvery = b.dataset.v === "custom" ? (CHORE_EVERY.some(([v]) => v === choreEvery) ? 10 : choreEvery) : Number(b.dataset.v);
  renderChoreEvery();
  if (b.dataset.v === "custom") $("#chore-every-n").focus();
});
$("#chore-every-n").addEventListener("input", () => { const n = Math.round(Number($("#chore-every-n").value)); if (n >= 1 && n <= 365) choreEvery = n; });
$("#chore-icons").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; choreIcon = b.dataset.i; renderChoreIcons(); });
$("#chore-name").addEventListener("input", () => { if (!choreIcon) renderChoreIcons(); $("#chore-err")?.classList.add("hidden"); $("#chore-name").removeAttribute("aria-invalid"); });
$("#chore-name").addEventListener("keydown", (e) => { if (e.key === "Enter") $("#chore-save").click(); });
function openChoreForm(c = null) {
  choreEdit = c ? c.id : null;
  choreEvery = c ? c.every : 7;
  choreIcon = c ? c.icon : null;
  $("#chore-form-title").textContent = c ? "Modifier la tâche" : "Nouvelle tâche";
  $("#chore-save").textContent = c ? "Enregistrer" : "Créer";
  $("#chore-delete").classList.toggle("hidden", !c);
  $("#chore-name").value = c ? c.name : "";
  $("#chore-last").value = c ? (c.every ? c.last || "" : c.due || "") : "";
  renderChoreEvery(); renderChoreIcons(); renderChoreHistory(c);
  $("#chore-list").before($("#chore-form")); // juste sous le titre, visible tout de suite
  $("#chore-form").classList.remove("hidden");
  $("#add-chore-btn").classList.add("hidden");
  $("#chore-form").scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  if (!c) $("#chore-name").focus({ preventScroll: true });
}
function renderChoreHistory(c) {
  const box = $("#chore-history");
  if (!c || !c.every) { box.classList.add("hidden"); box.innerHTML = ""; return; }
  const hs = new Set(choreHist(c)), n = hs.size, streak = choreStreak(c);
  const color = CHORE_ICONS[c.icon] || "#30b0c7";
  // 12 semaines, colonnes = semaines (lundi en haut), la plus récente à droite, comme les habitudes
  const end = new Date(); end.setHours(12, 0, 0, 0);
  const start = addDays(end, -((end.getDay() + 6) % 7) - 7 * 11);
  let sq = "";
  for (let d = new Date(start); d <= end; d = addDays(d, 1)) {
    const k = key(d);
    sq += `<span class="hq${hs.has(k) ? " on" : ""}${k === today() ? " today" : ""}" title="${k}"></span>`;
  }
  const first = choreHist(c)[0];
  box.innerHTML = `<label class="field">Historique</label>
    <div class="hist-stats"><div><b>${n}</b><span>fois</span></div><div><b>${streak}</b><span>à l'heure d'affilée</span></div>${first ? `<div><b class="sm">${new Date(first + "T12:00").toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}</b><span>1re fois</span></div>` : ""}</div>
    <div class="hist-grid" style="--tile:${color}" role="img" aria-label="${n} fois notées, dont ${[...hs].filter((k) => dayDiff(k, today()) < 84).length} sur les 12 dernières semaines">${sq}</div>
    ${n ? "" : `<div class="hint">Coche la tâche pour commencer son historique.</div>`}`;
  box.classList.remove("hidden");
}
function closeChoreForm() {
  $("#chore-form").classList.add("hidden");
  $("#add-chore-btn").classList.remove("hidden");
  for (const id of ["chore-err", "chore-every-err", "chore-last-err"]) $("#" + id)?.classList.add("hidden");
  for (const sel of ["#chore-name", "#chore-every-n", "#chore-last"]) $(sel).removeAttribute("aria-invalid");
  choreEdit = null;
}
$("#add-chore-btn").onclick = () => openChoreForm();
$("#chore-cancel").onclick = closeChoreForm;
$("#chore-save").onclick = () => {
  const name = $("#chore-name").value.trim();
  if (!name) {
    let err = $("#chore-err");
    if (!err) {
      err = document.createElement("div"); err.id = "chore-err"; err.className = "field-err"; err.setAttribute("role", "alert");
      err.textContent = "Donne un nom à ta tâche."; $("#chore-name").after(err);
    }
    err.classList.remove("hidden"); $("#chore-name").setAttribute("aria-invalid", "true");
    return $("#chore-name").focus();
  }
  if (!$("#chore-every-custom").classList.contains("hidden")) {
    const n = Number($("#chore-every-n").value);
    if (!Number.isInteger(n) || n < 1 || n > 365) return choreFieldErr("#chore-every-n", "chore-every-err", "Indique un nombre de jours entier, entre 1 et 365.");
    choreEvery = n;
  }
  $("#chore-every-err")?.classList.add("hidden");
  let date = $("#chore-last").value || null;
  if (date && choreEvery && date > today()) return choreFieldErr("#chore-last", "chore-last-err", "« Dernière fois » ne peut pas être dans le futur.");
  $("#chore-last-err")?.classList.add("hidden");
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) date = null;
  const data = { name, every: choreEvery, icon: choreIcon || guessIcon(name), last: choreEvery ? date : null, due: choreEvery ? null : date };
  const c = choreEdit && state.chores.find((x) => x.id === choreEdit);
  // même date : on garde « prev » pour pouvoir décocher
  if (c) { if (c.last !== data.last) { delete c.prev; if (c.last) delHist(c, c.last); if (data.last) addHist(c, data.last); } Object.assign(c, data); } // date corrigée : on remplace, on n ajoute pas
  else state.chores.push({ id: uid(), ...data, history: data.last ? [data.last] : [] });
  save(); closeChoreForm(); renderChores();
  toast(c ? "Tâche modifiée" : `« ${name} » ajoutée · ${everyLabel(choreEvery)}`, c ? "check" : "plus");
};
function choreFieldErr(sel, id, msg) {
  let err = $("#" + id);
  if (!err) { err = document.createElement("div"); err.id = id; err.className = "field-err"; err.setAttribute("role", "alert"); $(sel).after(err); }
  err.textContent = msg; err.classList.remove("hidden"); $(sel).setAttribute("aria-invalid", "true"); $(sel).focus();
}
$("#chore-every-n").addEventListener("input", () => { $("#chore-every-err")?.classList.add("hidden"); $("#chore-every-n").removeAttribute("aria-invalid"); });
$("#chore-last").addEventListener("input", () => { $("#chore-last-err")?.classList.add("hidden"); $("#chore-last").removeAttribute("aria-invalid"); });
$("#chore-delete").onclick = () => {
  const idx = state.chores.findIndex((x) => x.id === choreEdit);
  if (idx < 0) return closeChoreForm();
  const [c] = state.chores.splice(idx, 1);
  archiveChore(c); save(); closeChoreForm(); renderChores();
  toast(`« ${c.name} » supprimée`, "trash-2", () => { state.chores.splice(idx, 0, c); unarchiveChore(c); save(); renderChores(); });
};

// ---------- JEÛNE INTERMITTENT ----------
// Repères moyens (varient selon le dernier repas, l'activité, la personne). Sources :
// de Cabo & Mattson, NEJM 2019 ; Anton et al., Obesity 2018 (« metabolic switch » 12-36 h) ; Cahill, Annu Rev Nutr 2006.
const FAST_STAGES = [
  { h: 0, icon: "utensils", t: "Digestion", d: "Ton corps digère le dernier repas et utilise surtout son sucre. L'insuline est haute : le surplus part en réserve (glycogène, graisse)." },
  { h: 4, icon: "activity", t: "Fin de digestion", d: "L'insuline redescend. Le foie puise dans ses réserves de sucre (glycogène) pour garder ta glycémie stable." },
  { h: 8, icon: "flame", t: "Les graisses s'y mettent", d: "Le glycogène du foie diminue. Le corps libère de plus en plus de graisses pour produire de l'énergie, en plus du sucre." },
  { h: 12, icon: "refresh-cw", t: "Bascule métabolique", d: "Les réserves de sucre du foie sont bien entamées : la graisse devient un carburant majeur et le foie commence à fabriquer des corps cétoniques. Selon ton activité, cette bascule arrive entre 12 et 36 h." },
  { h: 16, icon: "zap", t: "Cétose légère", d: "Les corps cétoniques montent et nourrissent en partie le cerveau et les muscles. La faim vient par vagues : une vague passe souvent en 15 à 20 min, un verre d'eau aide." },
  { h: 24, icon: "battery-charging", t: "Graisses en premier", d: "Le glycogène du foie est presque épuisé : l'énergie vient surtout des graisses, et le foie fabrique le sucre nécessaire à partir du glycérol et d'acides aminés. L'hormone de croissance augmente, ce qui aide à préserver les muscles." },
  { h: 48, icon: "shield-alert", t: "Jeûne prolongé", d: "Cétose plus marquée. L'autophagie (recyclage des cellules) est surtout démontrée chez l'animal : chez l'humain, on ne sait pas encore dire à partir de quand elle augmente vraiment. Au-delà de 24 h, demande l'avis d'un médecin." },
];
const FAST_GOALS = [12, 14, 16, 18, 20, 24];
const fastState = () => (state.fast ||= { start: null, goal: 16 });
const fmtDur = (ms) => { const m = Math.max(0, Math.floor(ms / 60000)); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`; };
const fmtHM = (ms) => { const m = Math.max(0, Math.round(ms / 60000)), h = Math.floor(m / 60); return h ? `${h} h${m % 60 ? ` ${String(m % 60).padStart(2, "0")}` : ""}` : `${m} min`; };
const stageAt = (hours) => [...FAST_STAGES].reverse().find((s) => hours >= s.h);
let fastTimer = null;
function renderFast() {
  const f = fastState(), now = Date.now(), on = !!f.start;
  const el = on ? now - f.start : 0, hours = el / 36e5, goalMs = f.goal * 36e5;
  const st = stageAt(hours), next = FAST_STAGES.find((s) => s.h > hours);
  $("#fast-label").textContent = on ? `Commencé ${new Date(f.start).toLocaleString("fr-FR", { weekday: "long", hour: "2-digit", minute: "2-digit" })}` : "Pas de jeûne en cours";
  // Anneau : progression vers l'objectif + repères des étapes
  const R = 96, C = 2 * Math.PI * R, p = on ? Math.min(1, el / goalMs) : 0;
  const marks = FAST_STAGES.filter((s) => s.h > 0 && s.h < f.goal).map((s) => {
    const a = (s.h / f.goal) * 2 * Math.PI - Math.PI / 2;
    return `<circle cx="${110 + R * Math.cos(a)}" cy="${110 + R * Math.sin(a)}" r="4.5" class="fmark${hours >= s.h ? " passed" : ""}"><title>${s.h} h · ${s.t}</title></circle>`;
  }).join("");
  const done = on && el >= goalMs;
  $("#fast-ring").innerHTML = `<svg viewBox="0 0 220 220" aria-hidden="true">
      <circle cx="110" cy="110" r="${R}" class="ftrack"/>
      <circle cx="110" cy="110" r="${R}" class="fprog${done ? " done" : ""}" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - p)}" transform="rotate(-90 110 110)"/>${marks}</svg>
    <div class="fcenter"><div class="ftime">${fmtDur(el)}</div><div class="fsub">${on ? (done ? `Objectif ${f.goal} h atteint` : `sur ${f.goal} h`) : `objectif ${f.goal} h`}</div></div>`;
  $("#fast-ring").setAttribute("aria-label", on ? `Jeûne : ${fmtHM(el)} sur ${f.goal} heures` : "Pas de jeûne en cours");
  $("#fast-status").textContent = !on ? "Démarre quand tu finis ton dernier repas." : done ? `Bravo ! ${fmtHM(el - goalMs)} de plus que ton objectif.` : `Encore ${fmtHM(goalMs - el)} avant ton objectif.`;
  // Objectif (puces)
  $("#fast-goals").innerHTML = FAST_GOALS.map((g) => `<button class="chip${g === f.goal ? " on" : ""}" type="button" data-g="${g}" aria-pressed="${g === f.goal}">${g} h</button>`).join("");
  $("#fast-start").classList.toggle("hidden", on);
  $("#fast-stop").classList.toggle("hidden", !on);
  $("#fast-edit-start").textContent = on ? "Modifier l'heure de début" : "J'ai commencé plus tôt";
  // Étape actuelle
  $("#fast-now").innerHTML = on ? `<div class="fstage-now"><span class="fst-ico">${ic(st.icon)}</span><div><div class="fst-h">Maintenant · ${st.t}</div>
      <p>${st.d}</p>${next ? `<div class="fst-next">${ic("arrow-right")}${next.t} dans ${fmtHM(next.h * 36e5 - el)}</div>` : ""}</div></div>` : "";
  $("#fast-now").classList.toggle("hidden", !on);
  // Toutes les étapes
  $("#fast-stages").innerHTML = FAST_STAGES.map((s) => {
    const state_ = !on ? "" : s === st ? " current" : hours >= s.h ? " passed" : "";
    return `<div class="fstage${state_}"><span class="fst-dot">${state_ === " passed" ? ic("check") : ic(s.icon)}</span>
      <div class="grow"><div class="fst-h">${s.h === 0 ? "0 à 4 h" : s === FAST_STAGES.at(-1) ? `${s.h} h et +` : `${s.h} h`} · ${s.t}</div><p>${s.d}</p></div></div>`;
  }).join("");
  // Historique
  const list = (state.fasts || []).slice(-60);
  const box = $("#fast-history");
  if (!list.length) box.innerHTML = `<div class="empty">Tes jeûnes terminés apparaîtront ici.</div>`;
  else {
    const durs = list.map((x) => x.end - x.start), ok = list.filter((x) => x.end - x.start >= x.goal * 36e5).length;
    const avg = durs.reduce((a, b) => a + b, 0) / durs.length, best = Math.max(...durs);
    box.innerHTML = `<div class="hist-stats"><div><b>${list.length}</b><span>jeûnes</span></div><div><b class="sm">${fmtHM(avg)}</b><span>en moyenne</span></div><div><b class="sm">${fmtHM(best)}</b><span>record</span></div></div>
      <div class="hint" style="margin:-4px 0 10px">Objectif atteint ${ok} fois sur ${list.length}.</div>` +
      list.slice(-7).reverse().map((x, i) => {
        const d = x.end - x.start, hit = d >= x.goal * 36e5;
        return `<div class="fhist"><span class="fh-ico${hit ? " hit" : ""}">${ic(hit ? "check" : "minus")}</span>
          <div class="grow"><div>${fmtHM(d)}</div><div class="meta">${new Date(x.end).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" })} · objectif ${x.goal} h</div></div>
          <button class="btn btn-ghost btn-icon" type="button" data-i="${list.length - 1 - i}" aria-label="Supprimer ce jeûne">${ic("trash-2")}</button></div>`;
      }).join("");
    box.querySelectorAll("button[data-i]").forEach((b) => b.addEventListener("click", () => {
      const all = state.fasts, idx = all.length - list.length + Number(b.dataset.i), [x] = all.splice(idx, 1);
      save(); renderFast(); toast("Jeûne supprimé", "trash-2", () => { all.splice(idx, 0, x); save(); renderFast(); });
    }));
  }
  icons();
  clearInterval(fastTimer);
  if (on) fastTimer = setInterval(() => { if (!$("#tab-fast").classList.contains("hidden") && !document.hidden) renderFast(); }, 30000);
}
$("#fast-goals").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; fastState().goal = Number(b.dataset.g); save(); renderFast(); });
$("#fast-start").onclick = () => { const f = fastState(); f.start = Date.now(); save(); renderFast(); toast(`Jeûne lancé · objectif ${f.goal} h`, "hourglass"); };
$("#fast-stop").onclick = () => {
  const f = fastState(); if (!f.start) return;
  const entry = { start: f.start, end: Date.now(), goal: f.goal };
  (state.fasts ||= []).push(entry); if (state.fasts.length > 200) state.fasts.shift();
  f.start = null; save(); renderFast();
  const hit = entry.end - entry.start >= entry.goal * 36e5;
  if (hit) window.confetti?.({ particleCount: 60, spread: 70, origin: { y: 0.6 }, colors: ["#ff9500", "#ffcc00", "#34c759"], disableForReducedMotion: true });
  toast(`Jeûne terminé · ${fmtHM(entry.end - entry.start)}${hit ? " · objectif atteint" : ""}`, hit ? "trophy" : "check", () => {
    state.fasts.pop(); f.start = entry.start; save(); renderFast();
  });
};
// Début oublié : on choisit l'heure (jamais dans le futur, 7 jours max)
$("#fast-edit-start").onclick = () => {
  const f = fastState(), inp = $("#fast-start-at");
  const d = new Date(f.start || Date.now() - 36e5); d.setSeconds(0, 0);
  inp.value = new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
  $("#fast-start-row").classList.remove("hidden"); inp.focus();
};
$("#fast-start-cancel").onclick = () => $("#fast-start-row").classList.add("hidden");
$("#fast-start-ok").onclick = () => {
  const t = new Date($("#fast-start-at").value).getTime();
  if (!Number.isFinite(t) || t > Date.now() || t < Date.now() - 7 * 864e5) return toast("Choisis une heure passée (7 jours max)", "circle-alert");
  const f = fastState(), was = f.start; f.start = t; save();
  $("#fast-start-row").classList.add("hidden"); renderFast();
  toast(was ? "Heure de début modifiée" : `Jeûne lancé depuis ${fmtHM(Date.now() - t)}`, "hourglass");
};

// ---------- POIDS (Réglages) ----------
// state.weights = [{ date: "AAAA-MM-JJ", kg }] trié ; la dernière pesée met à jour le poids du calculateur
const weights = () => (state.weights ||= []);
function renderWeights() {
  const ws = weights(), box = $("#weight-box");
  $("#weight-date").max = today();
  if (!$("#weight-date").value) $("#weight-date").value = today();
  if (!ws.length) { box.innerHTML = `<div class="hint">Ajoute ta première pesée : le coach et le calculateur s'en serviront.</div>`; return; }
  const last = ws[ws.length - 1], first = ws[0];
  const m30 = ws.filter((w) => dayDiff(w.date, today()) <= 30);
  const diff = (a, b) => { const d = Math.round((b - a) * 10) / 10; return `${d > 0 ? "+" : d < 0 ? "−" : ""}${Math.abs(d).toLocaleString("fr-FR")} kg`; };
  // Courbe des 90 derniers jours
  const pts = ws.filter((w) => dayDiff(w.date, today()) <= 90);
  let svg = "";
  if (pts.length >= 2) {
    const W = 300, H = 90, P = 8, x0 = pts[0].date, span = Math.max(1, dayDiff(x0, pts[pts.length - 1].date));
    const kg = pts.map((p) => p.kg), lo = Math.min(...kg) - 0.5, hi = Math.max(...kg) + 0.5;
    const xy = pts.map((p) => [P + (dayDiff(x0, p.date) / span) * (W - 2 * P), P + (1 - (p.kg - lo) / (hi - lo)) * (H - 2 * P)]);
    svg = `<svg class="wchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Courbe du poids sur 90 jours, de ${pts[0].kg} à ${last.kg} kg">
      <polyline points="${xy.map((p) => p.join(",")).join(" ")}" fill="none" stroke="var(--sys-blue, #007aff)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
      ${xy.map((p) => `<circle cx="${p[0]}" cy="${p[1]}" r="3" fill="var(--sys-blue, #007aff)"/>`).join("")}</svg>`;
  }
  box.innerHTML = `<div class="hist-stats"><div><b>${last.kg.toLocaleString("fr-FR")}</b><span>kg actuel</span></div>
      <div><b class="sm">${m30.length >= 2 ? diff(m30[0].kg, last.kg) : "—"}</b><span>sur 30 jours</span></div>
      <div><b class="sm">${ws.length >= 2 ? diff(first.kg, last.kg) : "—"}</b><span>depuis le début</span></div></div>${svg}
    ${ws.slice(-4).reverse().map((w) => `<div class="list-row"><div class="grow">${w.kg.toLocaleString("fr-FR")} kg</div><span class="meta">${new Date(w.date + "T12:00").toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}</span>
      <button class="btn btn-ghost btn-icon" type="button" data-d="${w.date}" aria-label="Supprimer la pesée du ${w.date}">${ic("trash-2")}</button></div>`).join("")}`;
  box.querySelectorAll("button[data-d]").forEach((b) => b.addEventListener("click", () => {
    const i = ws.findIndex((w) => w.date === b.dataset.d), [w] = ws.splice(i, 1);
    save(); renderWeights(); toast("Pesée supprimée", "trash-2", () => { ws.splice(i, 0, w); save(); renderWeights(); });
  }));
  icons();
}
$("#weight-add").onclick = () => {
  const kg = Math.round(Number(String($("#weight-kg").value).replace(",", ".")) * 10) / 10, date = $("#weight-date").value || today();
  if (!(kg >= 30 && kg <= 300)) return toast("Poids entre 30 et 300 kg", "circle-alert");
  if (date > today()) return toast("Pas de pesée dans le futur", "circle-alert");
  const ws = weights(), old = ws.find((w) => w.date === date);
  if (old) old.kg = kg; else { ws.push({ date, kg }); ws.sort((a, b) => a.date.localeCompare(b.date)); if (ws.length > 400) ws.shift(); }
  const p = calcProfile(); if (ws[ws.length - 1].date === date) p.weight = kg; // le calculateur suit la dernière pesée
  save(); $("#weight-kg").value = ""; $("#weight-date").value = today(); renderWeights(); fillCalc();
  toast(old ? `Pesée du jour remplacée : ${kg} kg` : `Pesée ajoutée : ${kg} kg`, "scale");
};

// ---------- CE QUE LE COACH SAIT (Réglages) ----------
const coachState = () => (state.coach ||= { messages: [], memory: [] });
const MEM_MAX = 30, PIN_MAX = 10, MEM_TARGET = 15;
// Mémoire pleine : Gemini fusionne les infos non épinglées en ~15 lignes (un seul appel). En cas d'échec, on retire les plus anciennes.
async function compactMemory() {
  const c = coachState(), pinned = c.memory.filter((m) => m.pinned), loose = c.memory.filter((m) => !m.pinned);
  if (c.memory.length <= MEM_MAX) return;
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODELS.at(-1)}:generateContent`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": state.settings.geminiKey },
      referrerPolicy: "strict-origin", credentials: "omit", cache: "no-store",
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: `Tu ranges la mémoire d'un coach santé. Fusionne les doublons et les infos proches, garde la plus récente quand deux infos se contredisent (la liste va de la plus ancienne à la plus récente), retire ce qui est périmé ou anecdotique. Garde toutes les infos de santé (blessures, allergies, contraintes). Rends au plus ${MEM_TARGET} phrases courtes en français. Ne répète pas ces infos déjà épinglées : ${pinned.map((m) => m.text).join(" ; ") || "aucune"}.` }] },
        contents: [{ role: "user", parts: [{ text: loose.map((m) => `- ${m.text}`).join("\n") }] }],
        generationConfig: { responseMimeType: "application/json", responseSchema: { type: "ARRAY", items: { type: "STRING" } }, temperature: 0.2, maxOutputTokens: 700 },
      }),
    });
    if (!res.ok) throw new Error(res.status);
    const body = await res.json();
    const list = JSON.parse((body?.candidates?.[0]?.content?.parts || []).map((x) => x.text || "").join(""));
    const merged = (Array.isArray(list) ? list : []).map((x) => String(x).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 160)).filter(Boolean).slice(0, MEM_TARGET);
    if (merged.length < 3 && loose.length > 6) throw new Error("résumé trop court"); // garde-fou : on ne vide pas la mémoire
    c.memory = [...pinned, ...merged.map((text) => ({ text, at: today() }))];
  } catch {
    c.memory = [...pinned, ...loose.slice(-(MEM_MAX - pinned.length))];
  }
  save();
}
function renderCoachMemory() {
  $("#about-me").value = state.settings.aboutMe || "";
  const mem = coachState().memory, box = $("#coach-memory");
  const order = mem.map((m, i) => i).sort((a, b) => (!!mem[b].pinned - !!mem[a].pinned) || a - b); // épinglées en tête
  const nPin = mem.filter((m) => m.pinned).length;
  box.innerHTML = mem.length ? `<div class="field" style="font-size:13px">Retenu par le coach · ${mem.length}/${MEM_MAX}</div>` + order.map((i) => { const m = mem[i]; return `<div class="list-row${m.pinned ? " pinned" : ""}">
      <button class="btn btn-ghost btn-icon mem-pin" type="button" data-p="${i}" aria-pressed="${!!m.pinned}" aria-label="${m.pinned ? "Désépingler" : "Épingler"} : ${esc(m.text)}">${ic(m.pinned ? "pin" : "pin-off")}</button>
      <div class="grow mem-txt">${esc(m.text)}</div>
      <button class="btn btn-ghost btn-icon" type="button" data-i="${i}" aria-label="Oublier : ${esc(m.text)}">${ic("x")}</button></div>`; }).join("")
      + `<div class="hint">Épinglé = jamais effacé ni résumé (${nPin}/${PIN_MAX}). Au-delà de ${MEM_MAX} infos, le coach résume lui-même les autres.</div>`
    : `<div class="hint">Le coach notera ici ce que tu lui dis d'important (blessure, sport pratiqué, objectif…).</div>`;
  box.querySelectorAll("button[data-i]").forEach((b) => b.addEventListener("click", () => {
    const i = Number(b.dataset.i), [m] = mem.splice(i, 1);
    save(); renderCoachMemory(); toast("Oublié", "x", () => { mem.splice(i, 0, m); save(); renderCoachMemory(); });
  }));
  box.querySelectorAll("button[data-p]").forEach((b) => b.addEventListener("click", () => {
    const m = mem[Number(b.dataset.p)];
    if (!m.pinned && nPin >= PIN_MAX) return toast(`${PIN_MAX} infos épinglées au maximum`, "circle-alert");
    m.pinned = !m.pinned; if (!m.pinned) delete m.pinned;
    save(); renderCoachMemory(); toast(m.pinned ? "Épinglée : le coach ne l'oubliera jamais" : "Désépinglée", m.pinned ? "pin" : "pin-off");
  }));
  icons();
}
$("#about-me").addEventListener("change", () => { state.settings.aboutMe = $("#about-me").value.trim().slice(0, 800); save(); toast("Infos enregistrées", "check"); });

// ---------- COACH IA (Gemini) ----------
// Résumé compact des données : on n'envoie que des chiffres utiles (moins de tokens, moins de données personnelles).
function coachContext() {
  const t = today(), p = calcProfile(), kcalDay = kcalByDay(), d14 = [...Array(14)].map((_, i) => plusDays(t, -13 + i));
  const meals = d14.map((d) => {
    const ms = state.meals.filter((m) => m.day === d);
    return ms.length ? `${d.slice(5)}: ${Math.round(kcalDay[d] || 0)} kcal (${ms.map((m) => m.items.map((i) => i.nom.split(/[,(]/)[0].trim()).slice(0, 4).join("+")).join(" / ").slice(0, 160)})` : null;
  }).filter(Boolean);
  const habits = allHabits().map((h) => `${h.name}: ${d14.filter((d) => h.done[d]).length}/14 j, série ${streakInfo(h.done).n}`);
  const fasts = (state.fasts || []).slice(-5).map((f) => `${new Date(f.end).toISOString().slice(5, 10)} ${fmtHM(f.end - f.start)} (obj ${f.goal} h)`);
  if (state.fast?.start) fasts.push(`en cours depuis ${fmtHM(Date.now() - state.fast.start)}`);
  const ws = weights().slice(-10).map((w) => `${w.date.slice(5)}: ${w.kg}`);
  const chores = state.chores.slice(0, 10).map((c) => `${c.name} (${choreHist(c).length} fois)`);
  return [
    `Date : ${t}.`,
    (p.age ? `Profil : ${p.sex === "f" ? "femme" : "homme"}, ${p.age} ans, ${p.height ?? "?"} cm,` : `Profil : calculateur non rempli (sexe, âge, taille inconnus),`) + ` activité x${p.activity}, objectif « ${CALC_GOALS[p.goal]?.label || "?"} », objectif kcal ${state.settings.kcalGoal || 2200}/j${p.bf ? `, ${p.bf} % de gras` : ""}.`,
    state.settings.aboutMe ? `Ce qu'il dit de lui : ${state.settings.aboutMe}` : "",
    coachState().memory.length ? `Déjà retenu (épinglé = essentiel) : ${[...coachState().memory].sort((a, b) => !!b.pinned - !!a.pinned).map((m) => (m.pinned ? "[épinglé] " : "") + m.text).join(" ; ")}` : "",
    `Poids (MM-JJ: kg) : ${ws.join(", ") || "aucune pesée"}.`,
    `Repas notés sur 14 jours : ${meals.join(" | ") || "aucun"}.`,
    `Habitudes (sport compris) : ${habits.join(" ; ") || "aucune"}.`,
    `Jeûnes : ${fasts.join(", ") || "aucun"}.`,
    chores.length ? `Tâches : ${chores.join(", ")}.` : "",
  ].filter(Boolean).join("\n");
}
const COACH_PROMPT = "Tu es le coach santé de l'utilisateur dans son app « Carrés » : sport, alimentation, poids, habitudes, jeûne. " +
  "Réponds en français, en le tutoyant, de façon chaleureuse, concrète et courte (8 lignes max, listes à puces si utile). " +
  "Appuie-toi UNIQUEMENT sur les données fournies ; si une donnée manque, dis-le simplement et propose de la noter dans l'app. " +
  "Félicite les progrès réels, propose 1 à 3 actions précises. Reste prudent : pas de régime extrême, jamais sous 1 200 kcal (femme) / 1 500 kcal (homme) sans suivi, " +
  "et conseille un médecin en cas de douleur, blessure ou symptôme. Ne pose pas de diagnostic. " +
  "Dans « a_retenir », mets seulement les faits durables et nouveaux que l'utilisateur vient de dire sur lui (sport pratiqué, blessure, objectif, préférence, contrainte), formulés en une phrase courte ; sinon liste vide.";
const COACH_SCHEMA = { type: "OBJECT", properties: { reponse: { type: "STRING" }, a_retenir: { type: "ARRAY", items: { type: "STRING" } } }, required: ["reponse", "a_retenir"] };
// Coach : modèle léger d abord (rapide). « Précis » (réglage ou demande dans le message) : le plus gros modèle d abord.
const WANTS_BIG = /(gros|grand|meilleur|puissant|intelligent)\s+mod[eè]le|mod[eè]le\s+(le\s+)?(plus\s+)?(gros|puissant|intelligent|pr[eé]cis)|r[eé]fl[eé]chis\s+bien|mode\s+pr[eé]cis/i;
async function askCoach(question, precise = false) {
  // Précis : on insiste sur les gros modèles (2 tours) avant de se rabattre sur le léger en dernier recours
  const big = GEMINI_MODELS.filter((m) => !m.includes("lite")), lite = GEMINI_MODELS.filter((m) => m.includes("lite"));
  const tries = precise ? [...big, ...big, ...lite] : [...lite, ...big, ...lite, ...big];
  const fail = (msg) => Object.assign(new Error(msg), { userMessage: msg });
  // Historique valide pour Gemini : sans les erreurs, alternance user/model, commence par l'utilisateur
  const history = [];
  for (const m of coachState().messages.slice(-9, -1).filter((x) => !x.error)) {
    const role = m.role === "user" ? "user" : "model";
    if (!history.length && role === "model") continue;
    if (history.length && history[history.length - 1].role === role) history[history.length - 1].parts[0].text += "\n" + m.text.slice(0, 1200);
    else history.push({ role, parts: [{ text: m.text.slice(0, 1200) }] });
  }
  if (history.length && history[history.length - 1].role === "user") history.pop(); // la question en cours est ajoutée juste après
  let lastErr;
  for (const [n, model] of tries.entries()) {
    if (n === (precise ? big.length : GEMINI_MODELS.length)) await pause(2500); // tous saturés : on souffle avant le 2e tour
    let res;
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": state.settings.geminiKey },
        referrerPolicy: "strict-origin", credentials: "omit", cache: "no-store",
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: COACH_PROMPT + "\n\nDONNÉES DE L'UTILISATEUR :\n" + coachContext() }] },
          contents: [...history, { role: "user", parts: [{ text: question }] }],
          generationConfig: { responseMimeType: "application/json", responseSchema: COACH_SCHEMA, temperature: 0.6, maxOutputTokens: 900 },
        }),
      });
    } catch { throw fail("Pas de connexion internet."); }
    if (geminiBusy(res.status)) { lastErr = fail(busyMsg(res.status)); continue; }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const m = String(body?.error?.message || "");
      if ((res.status === 400 && /api key/i.test(m)) || res.status === 401 || res.status === 403) throw fail("Clé Gemini refusée. Vérifie-la dans Réglages.");
      if (res.status === 429) throw fail("Limite gratuite de Gemini atteinte. Réessaie dans une minute (ou demain).");
      throw fail(`Le coach n'a pas pu répondre (erreur ${res.status}${m ? ` : ${m.replace(/\s+/g, " ").slice(0, 160)}` : ""}).`);
    }
    const text = (body?.candidates?.[0]?.content?.parts || []).map((x) => x.text || "").join("");
    let data; try { data = JSON.parse(text); } catch { const why = body?.candidates?.[0]?.finishReason || body?.promptFeedback?.blockReason || "vide"; throw fail(`Réponse illisible (${String(why).slice(0, 40)}). Réessaie.`); }
    return {
      model,
      reponse: String(data?.reponse || "").slice(0, 3000).trim() || "Je n'ai pas de réponse pour l'instant.",
      a_retenir: (Array.isArray(data?.a_retenir) ? data.a_retenir : []).map((x) => String(x).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 160)).filter(Boolean).slice(0, 3),
    };
  }
  throw lastErr;
}
// Mise en forme sûre : on échappe tout, puis seulement **gras** et listes
const coachFmt = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").split("\n").map((l) => /^\s*[-•*]\s+/.test(l) ? `<li>${l.replace(/^\s*[-•*]\s+/, "")}</li>` : l ? `<p>${l}</p>` : "").join("").replace(/(<li>.*?<\/li>)+/g, (m) => `<ul>${m}</ul>`);
let coachBusy = false;
function renderCoach() {
  renderWeek();
  const c = coachState(), box = $("#coach-msgs");
  const hasKey = !!state.settings.geminiKey;
  $("#coach-nokey").classList.toggle("hidden", hasKey);
  $("#coach-form").classList.toggle("hidden", !hasKey);
  $("#coach-quick").classList.toggle("hidden", !hasKey || coachBusy);
  document.querySelectorAll("#coach-mode button").forEach((b) => { const on = (b.dataset.v === "precise") === !!state.settings.coachPrecise; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
  box.innerHTML = !c.messages.length ? `<div class="coach-empty">${ic("sparkles")}<div>Ton coach voit tes repas, tes habitudes (sport compris), tes jeûnes et ton poids. Demande-lui un bilan ou parle-lui de toi : il retient l'essentiel.</div></div>`
    : c.messages.map((m) => `<div class="bubble ${m.role}">${m.role === "user" ? esc(m.text) : coachFmt(m.text)}${m.model ? `<div class="model-note">${m.precise && m.model.includes("lite") ? "Mode précis demandé, mais les gros modèles étaient saturés : réponse du modèle rapide" : `${m.model.includes("lite") ? "Rapide" : "Précis"} · ${esc(m.model)}`}</div>` : ""}${m.saved?.length ? `<div class="mem-note">${ic("bookmark")}Retenu : ${m.saved.map(esc).join(" · ")}</div>` : ""}</div>`).join("")
      + (coachBusy ? `<div class="bubble ai typing" aria-label="Le coach écrit">${ic("loader-circle", "spin")}Le coach réfléchit…</div>` : "");
  icons();
}
async function sendCoach(text) {
  text = String(text || "").trim().slice(0, 1000);
  if (!text || coachBusy) return;
  const c = coachState();
  c.messages.push({ role: "user", text, at: Date.now() });
  coachBusy = true; $("#coach-input").value = ""; save(); renderCoach(); scrollCoach();
  try {
    const precise = state.settings.coachPrecise || WANTS_BIG.test(text);
    const r = await askCoach(text, precise);
    const known = new Set(c.memory.map((m) => norm(m.text)));
    const saved = r.a_retenir.filter((x) => !known.has(norm(x)));
    for (const x of saved) c.memory.push({ text: x, at: today() });
    if (c.memory.length > MEM_MAX) await compactMemory();
    c.messages.push({ role: "ai", text: r.reponse, saved, at: Date.now(), model: r.model, precise });
  } catch (e) {
    c.messages.push({ role: "ai", text: "Erreur : " + (e.userMessage || "Erreur inattendue."), at: Date.now(), error: true });
  }
  if (c.messages.length > 60) c.messages.splice(0, c.messages.length - 60);
  coachBusy = false; save(); renderCoach(); scrollCoach();
}
const scrollCoach = () => requestAnimationFrame(() => $("#coach-msgs").lastElementChild?.scrollIntoView({ block: "end", behavior: "smooth" }));
$("#coach-form").addEventListener("submit", (e) => { e.preventDefault(); sendCoach($("#coach-input").value); });
$("#coach-quick").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) sendCoach(b.textContent); });
$("#coach-mode").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; state.settings.coachPrecise = b.dataset.v === "precise"; save(); renderCoach(); });
$("#coach-clear").onclick = () => {
  const c = coachState(); if (!c.messages.length) return;
  const old = c.messages; c.messages = []; save(); renderCoach();
  toast("Conversation effacée (la mémoire reste)", "trash-2", () => { c.messages = old; save(); renderCoach(); });
};

// ---------- BILAN DE LA SEMAINE (calculé sur l'appareil, sans IA) ----------
let weekOffset = 0; // 0 = cette semaine, -1 = la précédente
function weekDays(off) {
  const now = new Date(); now.setHours(12, 0, 0, 0);
  const mon = addDays(now, -((now.getDay() + 6) % 7) + 7 * off);
  return [...Array(7)].map((_, i) => key(addDays(mon, i)));
}
function weekStats(off) {
  const t = today(), days = weekDays(off), past = days.filter((d) => d <= t), goal = Number(state.settings.kcalGoal) || 2200;
  const hs = allHabits(), done = hs.reduce((a, h) => a + past.filter((d) => h.done[d]).length, 0), possible = hs.length * past.length;
  const best = hs.map((h) => [h.name, past.filter((d) => h.done[d]).length]).sort((a, b) => b[1] - a[1])[0];
  const kd = kcalByDay(), noted = past.filter((d) => kd[d] > 0);
  const inTarget = noted.filter((d) => kd[d] >= goal * 0.7 && kd[d] <= goal).length;
  const ws = weights(), inW = ws.filter((w) => days.includes(w.date)), before = ws.filter((w) => w.date < days[0]).pop();
  const startW = before || inW[0], endW = inW[inW.length - 1];
  const fs = (state.fasts || []).filter((f) => days.includes(key(new Date(f.end))));
  const choresDone = state.chores.reduce((a, c) => a + choreHist(c).filter((d) => days.includes(d)).length, 0);
  return {
    days, past: past.length,
    habitPct: possible ? Math.round((done / possible) * 100) : null, best: best && best[1] ? best : null,
    mealsDays: noted.length, kcalAvg: noted.length ? Math.round(noted.reduce((a, d) => a + kd[d], 0) / noted.length) : null, inTarget,
    weightDiff: startW && endW && startW !== endW ? Math.round((endW.kg - startW.kg) * 10) / 10 : null, weightNow: endW?.kg ?? null,
    fasts: fs.length, fastAvg: fs.length ? fs.reduce((a, f) => a + f.end - f.start, 0) / fs.length : null, fastHit: fs.filter((f) => f.end - f.start >= f.goal * 36e5).length,
    chores: choresDone,
  };
}
function renderWeek() {
  const box = $("#week-card"); if (!box) return;
  const s = weekStats(weekOffset), p = weekStats(weekOffset - 1);
  const fmtD = (k) => new Date(k + "T12:00").toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
  // Évolution par rapport à la semaine d'avant : flèche + écart, en vert quand c'est mieux
  const delta = (a, b, unit = "", goodUp = true) => {
    if (a == null || b == null || a === b) return "";
    const up = a > b, good = up === goodUp, d = Math.abs(Math.round((a - b) * 10) / 10);
    return `<span class="wk-delta ${good ? "good" : "bad"}">${ic(up ? "trending-up" : "trending-down")}${d.toLocaleString("fr-FR")}${unit}</span>`;
  };
  const tile = (icon, color, value, label, sub = "") => `<div class="wk-tile"><span class="wk-ico" style="background:${color}">${ic(icon)}</span>
    <div class="wk-val">${value}</div><div class="wk-lab">${label}</div>${sub ? `<div class="wk-sub">${sub}</div>` : ""}</div>`;
  const goal = Number(state.settings.kcalGoal) || 2200;
  box.innerHTML = `<div class="wk-head"><div><div class="wk-title">Bilan de la semaine</div>
      <div class="meta">${fmtD(s.days[0])} au ${fmtD(s.days[6])}</div></div>
      <div class="wk-nav"><button class="btn btn-ghost btn-icon" type="button" data-w="-1" aria-label="Semaine précédente">${ic("chevron-left")}</button>
      <button class="btn btn-ghost btn-icon" type="button" data-w="1" aria-label="Semaine suivante"${weekOffset >= 0 ? " disabled" : ""}>${ic("chevron-right")}</button></div></div>
    <div class="wk-grid">
      ${tile("layout-grid", "#34c759", s.habitPct == null ? "—" : `${s.habitPct} %`, "habitudes faites", delta(s.habitPct, p.habitPct, " pts") || (s.best ? esc(s.best[0]) + " en tête" : ""))}
      ${tile("utensils", "#ff2d55", s.kcalAvg == null ? "—" : s.kcalAvg.toLocaleString("fr-FR"), "kcal / jour noté", s.mealsDays ? `${s.inTarget}/${s.mealsDays} j dans l'objectif (${goal.toLocaleString("fr-FR")})` : "aucun repas noté")}
      ${tile("scale", "#007aff", s.weightDiff == null ? (s.weightNow ? `${s.weightNow.toLocaleString("fr-FR")} kg` : "—") : `${s.weightDiff > 0 ? "+" : ""}${s.weightDiff.toLocaleString("fr-FR")} kg`, "poids", s.weightNow ? `${s.weightNow.toLocaleString("fr-FR")} kg en fin de semaine` : "aucune pesée")}
      ${tile("hourglass", "#ff9500", s.fasts ? String(s.fasts) : "0", `jeûne${s.fasts > 1 ? "s" : ""}`, s.fasts ? `moyenne ${fmtHM(s.fastAvg)} · ${s.fastHit} objectif${s.fastHit > 1 ? "s" : ""}` : "")}
      ${tile("list-checks", "#30b0c7", String(s.chores), `tâche${s.chores > 1 ? "s" : ""} faite${s.chores > 1 ? "s" : ""}`, delta(s.chores, p.chores))}
      ${tile("calendar-check", "#af52de", `${s.mealsDays}/${s.past}`, "jours avec repas notés", delta(s.mealsDays, p.mealsDays, " j"))}
    </div>
    <button class="btn btn-outline btn-block" id="week-ask" type="button">${ic("sparkles")}Demander l'avis du coach sur cette semaine</button>`;
  box.querySelectorAll("button[data-w]").forEach((b) => b.addEventListener("click", () => { weekOffset = Math.min(0, weekOffset + Number(b.dataset.w)); renderWeek(); }));
  $("#week-ask").onclick = () => {
    if (!state.settings.geminiKey) return toast("Ajoute ta clé Gemini dans Réglages", "key-round");
    sendCoach(weekOffset === 0 ? "Fais-moi un bilan de ma semaine en cours, avec ce qui va bien et 2 ou 3 choses à améliorer." : "Fais-moi un bilan de ma semaine dernière, avec ce qui va bien et 2 ou 3 choses à améliorer.");
  };
  icons();
}

// ---------- REPAS ----------
const r1 = (x) => Math.round(x * 10) / 10; // protéines au dixième de gramme
// Objectif protéines : réglé (Réglages ou calculateur), sinon 1,6 g/kg si le poids est connu
const protGoal = () => Number(state.settings.protGoal) || (state.settings.profile?.weight ? Math.round(state.settings.profile.weight * 1.6 / 5) * 5 : 100);
const mealProt = (m) => r1((m.items || []).reduce((s, i) => s + (Number(i.prot) || 0), 0));
function kcalByDay() {
  const m = {};
  for (const meal of state.meals) m[meal.day] = (m[meal.day] || 0) + meal.kcal;
  return m;
}
function mealsByDay() {
  const m = {};
  for (const meal of state.meals) m[meal.day] = (m[meal.day] || 0) + 1;
  return m;
}
// Couleur d'un jour : rien noté = vide ; au-dessus de l'objectif = orange ;
// au moins 2 repas OU la moitié de l'objectif = vert ; sinon vert pâle (journée incomplète)
function dayColor(kcal, nMeals, goal) {
  if (!nMeals) return null;
  if (kcal > goal) return "#ff9f0a";
  if (kcal >= goal * 0.7) return "#16a34a";
  return "#9be9a8";
}
// Série de jours avec au moins un repas noté (la série d'hier compte encore aujourd'hui)
function notedStreak(counts) {
  let n = 0, d = new Date();
  if (!counts[key(d)]) d = addDays(d, -1);
  while (counts[key(d)]) { n++; d = addDays(d, -1); }
  return n;
}
function renderFood() {
  const goal = Number(state.settings.kcalGoal) || 2200;
  const byDay = kcalByDay();
  const t = today();
  const k = byDay[t] || 0;
  $("#kcal-today").textContent = k;
  $("#kcal-goal-label").textContent = `/ ${goal} kcal`;
  const pct = Math.min(100, (k / goal) * 100);
  $("#kcal-bar").style.width = pct + "%";
  // Anneau d'activité : un tour = objectif atteint
  const C = 2 * Math.PI * 50;
  $("#ring-val").style.strokeDashoffset = C * (1 - Math.min(1, k / goal));
  $("#ring-num").textContent = k;
  $("#ring-sub").textContent = `/ ${goal} kcal`;
  const pg = protGoal(), pt = Math.round(state.meals.filter((m) => m.day === t).reduce((s, m) => s + mealProt(m), 0));
  $("#prot-num").textContent = pt;
  $("#prot-sub").textContent = `/ ${pg} g`;
  $("#prot-bar").style.width = Math.min(100, (pt / pg) * 100) + "%";
  document.querySelector(".prot-col").classList.toggle("done", pt >= pg);
  $("#prot-line").textContent = `Protéines ${pt} / ${pg} g`;
  $("#kcal-bar").style.background = k > goal ? "#ff9f0a" : "var(--accent)";
  const counts = mealsByDay();
  const st = notedStreak(counts);
  $("#day-streak").innerHTML = st
    ? `${ic("flame")}<b style="color:var(--fg)">${st}</b>&nbsp;jour${st > 1 ? "s" : ""} noté${st > 1 ? "s" : ""} d'affilée`
    : "Note un repas pour lancer ta série";
  const left = goal - k;
  $("#food-sub").textContent = k === 0 ? "Photographie ton premier repas du jour." : left >= 0 ? `Encore ${left} kcal disponibles` : `${-left} kcal au-dessus de l'objectif`;

  const grid = $("#kcal-grid"); grid.innerHTML = "";
  for (const d of gridDays(weeksThatFit(grid))) {
    const sq = document.createElement("div");
    sq.className = "sq" + (d.key === t ? " today" : "");
    if (d.future) { sq.style.visibility = "hidden"; grid.appendChild(sq); continue; }
    const col = dayColor(byDay[d.key] || 0, counts[d.key] || 0, goal);
    if (col) sq.style.background = col;
    const label = new Date(d.key + "T12:00").toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
    const n = counts[d.key] || 0;
    sq.dataset.info = n ? `${label} · ${byDay[d.key]} kcal · ${n} repas` : `${label} · rien de noté`;
    sq.setAttribute("role", "button"); sq.tabIndex = -1; sq.setAttribute("aria-label", sq.dataset.info);
    grid.appendChild(sq);
  }
  grid.setAttribute("role", "group");
  grid.setAttribute("aria-label", "Historique des repas : touche ou fais glisser le doigt sur un jour");
  // Toucher un carré, ou glisser le doigt dessus : le jour est entouré et son résumé s'affiche
  const pick = (el) => {
    if (!el?.dataset?.info) return;
    grid._sel?.classList.remove("sel"); el.classList.add("sel"); grid._sel = el;
    $("#day-info").innerHTML = ic("calendar") + esc(el.dataset.info); icons();
  };
  // Le dernier jour est atteignable au clavier / avec VoiceOver
  const days = grid.querySelectorAll(".sq[data-info]");
  if (days.length) days[days.length - 1].tabIndex = 0;
  grid.onpointerdown = (e) => { grid._drag = true; pick(e.target.closest(".sq")); };
  grid.onpointermove = (e) => { if (grid._drag) pick(document.elementFromPoint(e.clientX, e.clientY)?.closest?.(".sq")); };
  grid.onpointerup = grid.onpointercancel = grid.onpointerleave = () => { grid._drag = false; };
  grid.onkeydown = (e) => { if (e.key === "Enter") pick(e.target.closest(".sq")); };
  grid.scrollLeft = grid.scrollWidth;

  const list = $("#meal-list");
  const todays = state.meals.filter((m) => m.day === t).sort((a, b) => b.at - a.at);
  list.innerHTML = todays.length ? "" : `<div class="empty">Aucun repas enregistré aujourd'hui.</div>`;
  for (const m of todays) {
    const row = document.createElement("div");
    row.className = "meal";
    const time = new Date(m.at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
    row.innerHTML = `
      ${m.thumb ? `<img class="thumb" src="${m.thumb}" alt="">` : `<div class="thumb">${ic("utensils")}</div>`}
      <button type="button" class="grow meal-open" aria-label="Modifier ${esc(m.title)}, ${time}, ${m.kcal} kcal"><div class="name-row"><span class="name" style="font-size:15px">${esc(m.title)}</span><span class="kcal">${m.kcal}&nbsp;<span class="meta" style="display:inline">kcal</span></span></div>
        <div class="meta">${m.type && m.type !== m.title ? esc(m.type) + " · " : ""}${time} · ${m.items.length} aliment${m.items.length > 1 ? "s" : ""}</div>
        <div class="meta meal-items">${m.items.map((i) => esc(i.nom.split(/[,(]/)[0].trim())).join(", ")}</div></button>
      <button class="btn btn-ghost btn-icon" aria-label="Supprimer ${esc(m.title)} de ${time}">${ic("trash-2")}</button>`;
    row.addEventListener("click", (e) => { if (!e.target.closest(".btn-icon")) editMeal(m); });
    row.querySelector(".btn-icon").onclick = () => {
      const i = state.meals.indexOf(m);
      state.meals.splice(i, 1); save(); renderFood();
      toast("Repas supprimé", "trash-2", () => { state.meals.splice(i, 0, m); save(); renderFood(); });
    };
    list.appendChild(row);
  }
  icons();
}

// --- analyse photo ---
let draft = null; // { items, thumb, title }

function readImage(file, maxSide, quality) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const r = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * r); c.height = Math.round(img.height * r);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => reject(new Error("Image illisible"));
    img.src = URL.createObjectURL(file);
  });
}

// Type de repas proposé selon l'heure
const MEAL_TYPES = ["Petit-déjeuner", "Déjeuner", "Collation", "Dîner"];
function setMealType(t) {
  if (draft) draft.type = t;
  document.querySelectorAll("#meal-type button").forEach((b) => {
    b.classList.toggle("on", b.dataset.type === t);
    b.setAttribute("aria-pressed", String(b.dataset.type === t));
  });
}
document.querySelectorAll("#meal-type button").forEach((b) => (b.onclick = () => setMealType(b.dataset.type)));
function autoTitle(d = new Date()) {
  const h = d.getHours() + d.getMinutes() / 60;
  return h < 11 ? "Petit-déjeuner" : h < 15 ? "Déjeuner" : h < 18 ? "Collation" : "Dîner";
}

$("#photo-input").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  const big = await readImage(file, 1024, 0.82);
  const thumb = await readImage(file, 160, 0.7);
  openAnalysis(big, "Analyse de la photo");
  showDraft({ title: "", type: autoTitle(), items: [], thumb });
  if (!aiKey()) {
    setStatus(`<div class="err">${ic("key-round")}<span>Ajoute ta clé ${aiName()} dans Réglages pour l'estimation automatique. En attendant, cherche les aliments ci-dessous.</span></div>`);
    return;
  }
  setStatus(`<div class="status">${ic("loader-circle", "spin")}Analyse de la photo avec ${aiName()}…</div>`);
  try {
    const res = cleanMeal(await (aiProvider() === "gemini" ? estimateGemini : estimateCalories)(big.split(",")[1]));
    if (!draft) return; // feuille fermée entre-temps
    setStatus(`<div class="status">${ic("sparkles")}Estimation ${res.confiance === "elevee" ? "plutôt fiable" : res.confiance === "moyenne" ? "approximative" : "incertaine"}. Corrige si besoin.</div>`);
    draft.title = res.titre || draft.title;
    $("#meal-title").value = draft.title;
    for (const a of res.aliments) draft.items.push({ nom: a.quantite ? `${a.nom} (${a.quantite})` : a.nom, kcal: a.kcal, g: parseGrams(a.quantite), prot: a.prot });
    renderItems();
  } catch (err) {
    console.error(err);
    setStatus(`<div class="err">${ic("circle-alert")}<span>${esc(err.userMessage || "L'analyse a échoué. Vérifie ta connexion ou ta clé.")}</span></div>`);
  }
});
function parseGrams(s) { const m = /(\d+(?:[.,]\d+)?)\s*g\b/i.exec(s || ""); return m ? Math.round(parseFloat(m[1].replace(",", "."))) : null; }

// Rouvre un repas enregistré dans la même feuille ; l'enregistrement le remplace (même jour, même heure)
function editMeal(m) {
  const type = m.type || (MEAL_TYPES.includes(m.title) ? m.title : autoTitle(new Date(m.at)));
  const title = m.title === type ? "" : m.title;
  openAnalysis(null, "Modifier le repas");
  setStatus("");
  showDraft({ title, type, items: m.items.map((i) => ({ ...i })), thumb: m.thumb, editId: m.id });
  draft.orig = JSON.stringify([title, type, m.items]);
  renderResults();
  $("#delete-meal").classList.remove("hidden");
  $("#delete-meal").onclick = () => {
    const i = state.meals.indexOf(m);
    if (i < 0) return closeAnalysis(false);
    state.meals.splice(i, 1); save(); closeAnalysis(false); renderFood();
    toast("Repas supprimé", "trash-2", () => { state.meals.splice(i, 0, m); save(); renderFood(); });
  };
}

$("#manual-btn").onclick = () => {
  openAnalysis(null, "Nouveau repas");
  setStatus("");
  showDraft({ title: "", type: autoTitle(), items: [], thumb: null });
  $("#food-q").focus();
};

function draftChanged() {
  if (!draft) return false;
  if (draft.editId) {
    const items = draft.items.map(({ custom, ...i }) => i);
    return JSON.stringify([$("#meal-title").value.trim(), draft.type, items]) !== draft.orig;
  }
  return draft.items.some((i) => i.nom.trim() || i.kcal);
}
// Ferme la feuille si elle est ouverte (en demandant si un repas serait perdu) ; renvoie false si l'utilisateur veut rester
function closeAnalysisIfOpen() {
  if ($("#analysis").classList.contains("hidden")) return true;
  if (draftChanged() && !confirm(draft?.editId ? "Abandonner les modifications ?" : "Abandonner ce repas ? Les aliments ajoutés seront perdus.")) return false;
  closeAnalysis(false);
  return true;
}
function closeAnalysis(ask = true) {
  if (ask && draftChanged() && !confirm(draft.editId ? "Abandonner les modifications ?" : "Abandonner ce repas ? Les aliments ajoutés seront perdus.")) return;
  $("#analysis").classList.add("hidden"); $("#sheet-dim").classList.remove("show");
  const wasOpen = document.body.classList.contains("sheet-open");
  document.body.classList.remove("sheet-open");
  if (wasOpen && isAppleTheme()) window.scrollTo(0, sheetBackY); // retour là où on était dans l'onglet
  draft = null; offAbort?.abort();
}
$("#sheet-dim").onclick = () => closeAnalysis();
const isAppleTheme = () => document.documentElement.dataset.theme === "apple";
let sheetBackY = 0;
function openAnalysis(src, title) {
  $("#sheet-title").textContent = title;
  if (!document.body.classList.contains("sheet-open")) sheetBackY = window.scrollY;
  $("#analysis").classList.remove("hidden");
  if (!isAppleTheme()) $("#sheet-dim").classList.add("show"); // style Apple : la feuille prend toute la page
  document.body.classList.add("sheet-open");
  $("#analysis-body").classList.add("hidden");
  $("#sheet-foot").classList.add("hidden");
  const p = $("#preview");
  if (src) { p.src = src; p.classList.remove("hidden"); } else p.classList.add("hidden");
  if (isAppleTheme()) window.scrollTo(0, 0);
  else $("#analysis").scrollIntoView({ behavior: "smooth", block: "start" });
  loadFoods(); // charge la table Ciqual en arrière-plan
}
function setStatus(html) { $("#analysis-status").innerHTML = html; icons(); }
function showDraft(d) {
  draft = d;
  $("#delete-meal").classList.add("hidden");
  $("#meal-title").value = d.title || "";
  setMealType(d.type || autoTitle());
  $("#food-q").value = "";
  $("#fav-toggle").checked = false;
  closeQty();
  renderItems();
  renderResults();
  $("#analysis-body").classList.remove("hidden");
  $("#sheet-foot").classList.remove("hidden");
}

// ---------- Base d'aliments (Ciqual) + produits (Open Food Facts) ----------
let FOODS = null, foodsLoading = null;
const norm = (s) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/œ/g, "oe").replace(/æ/g, "ae");
function loadFoods() {
  if (FOODS || foodsLoading) return foodsLoading;
  foodsLoading = fetch("aliments.json").then((r) => r.json()).then((d) => {
    FOODS = d.aliments.map(([nom, gi, kcal, p, g, l]) => ({ nom, groupe: d.groupes[gi], k100: kcal, p, g, l, n: norm(nom) }));
    if (draft && $("#food-q").value.trim()) renderResults();
  }).catch(() => { foodsLoading = null; });
  return foodsLoading;
}
const pluralCount = {};
function searchFoods(q) {
  if (!FOODS) return [];
  const nq = norm(q).trim();
  // Pluriels : « lentilles » doit trouver « Lentille… », « tomates » → « Tomate… »
  // Chaque mot est cherché au singulier ; la forme exacte tapée garde un bonus (« pates » ≠ « pâté »)
  const raw = nq.split(/[\s,']+/).filter(Boolean);
  if (!raw.length) return [];
  // Pluriel qui commence beaucoup de noms (« Pâtes … ») → on le garde ; sinon singulier (« haricots » → « Haricot vert »)
  const toks = raw.map((t) => {
    if (t.length <= 3 || !/[sx]$/.test(t)) return t;
    const re = new RegExp(`^${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z]|$)`);
    pluralCount[t] ??= FOODS.filter((f) => re.test(f.n)).length;
    return pluralCount[t] >= 8 ? t : t.slice(0, -1);
  });
  const nqs = toks.join(" "); // requête au singulier, pour comparer le début des noms
  const out = [];
  for (const f of FOODS) {
    if (!toks.every((t) => f.n.includes(t))) continue;
    let s = 0;
    const head = f.n.startsWith(nq) ? nq : f.n.startsWith(nqs) ? nqs : null;
    if (head) s += head === nq ? 100 : 85;
    for (const t of raw) if (f.n.includes(t)) s += 6; // forme exacte tapée
    const first = f.n.split(/[\s,]/)[0];
    if (toks.some((t) => first.startsWith(t))) s += 40;
    for (const t of toks) if (new RegExp(`(^|[\\s,(])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(f.n)) s += 10;
    if (/preemball/.test(f.n)) s -= 15;
    for (const t of toks) if (new RegExp(`(^|[^a-z])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}s?([^a-z]|$)`).test(f.n)) s += 8; // mot entier : « lait » ≠ « laitue »
    // Fruits et légumes de salade : on les mange surtout crus ; le reste surtout cuit (riz, pâtes…)
    const rawFood = /^(tomate|concombre|carotte|salade|laitue|radis|poivron|avocat|pomme|poire|banane|fraise|orange|clementine|mandarine|raisin|kiwi|peche|nectarine|abricot|cerise|melon|pasteque|ananas|mangue|framboise|myrtille|citron|pamplemousse|endive|chou rouge|celeri)/.test(f.n);
    if (rawFood) { if (/\b(cru|crue|crus|crues)\b/.test(f.n)) s += 12; }
    else if (/\b(cuit|cuite|cuites|cuits)\b/.test(f.n)) s += 9;
    else if (/\b(cru|crue|crus|crues)\b/.test(f.n)) {
      // Féculents et légumineuses se mangent cuits : la version crue compterait ~2,5× trop de kcal
      s += /^(riz|pates|semoule|quinoa|boulgour|ble|lentille|haricot|pois|flocon|polenta|nouille|vermicelle)/.test(f.n) ? -40 : 3;
    }
    if (head) {
      const after = f.n.slice(head.length);
      if (/^\s*[,(]/.test(after)) s += 30;                          // « pomme, chair… », « banane, chair… »
      else if (/^ (de|d'|a |au |aux )/.test(after)) s -= 25;       // « pomme de terre », « pain au… »
    }
    // Formes sèches / en poudre : bien plus caloriques au gramme, jamais devant l'aliment normal
    if (/\b(seche|seches|sec|deshydrate|en poudre|lyophilise)/.test(f.n) && !/\b(sec|seche|poudre|deshydrate)/.test(nq))
      s -= /^(riz|pates|semoule|quinoa|boulgour|ble|lentille|haricot|pois|flocon|polenta|nouille|vermicelle)/.test(f.n) || /poudre|deshydrate|lyophilise/.test(f.n) ? 40 : 15;
    if (/\b(puree|soupe|veloute|compote|jus|nectar|sirop)\b/.test(f.n) && !/(puree|soupe|veloute|compote|jus|nectar|sirop)/.test(nq)) s -= 20;
    if (/(blanc|jaune) d'oeuf/.test(f.n) && !/blanc|jaune/.test(nq)) s -= 50; // l'œuf entier d'abord
    if (/aliment moyen|par ex|courant|sans precision|standard/.test(f.n)) s += 14; // forme de référence (« Pâtes sèches, standard », « Tomate sans précision »)
    // Préparations et conserves après l'aliment simple, sauf si on les cherche
    const prep = /farci|en sauce|carbonara|bolognaise|cuisine|appertis|concentre|coulis|en conserve|pour bebe|garni|sandwich/;
    const pm = f.n.match(prep);
    if (pm && !nq.includes(pm[0])) s -= 30;
    if (/sans precision|standard/.test(f.n)) s += 25;
    if (/standard/.test(f.n)) s += 10; // « Pâtes sèches, standard » avant les pâtes fraîches // « Tomate sans précision, crue », « Pâtes sèches, standard, cuites »
    if (/^oeuf/.test(f.n) && /\b(dur|poche|brouille|a la coque|au plat)\b/.test(f.n)) s += 15; // l'œuf comme on le mange
    s -= f.n.length / 8;
    out.push([s, f]);
  }
  return out.sort((a, b) => b[0] - a[0]).slice(0, 30).map((x) => x[1]);
}

let offAbort = null, offTimer = null, offResults = [], offState = "idle";
function searchOFF(q) {
  clearTimeout(offTimer); offAbort?.abort();
  offResults = []; offState = q.length >= 3 ? "loading" : "idle";
  if (offState === "idle") return;
  offTimer = setTimeout(async () => {
    offAbort = new AbortController();
    try {
      // Moteur de recherche d'Open Food Facts (search-a-licious) ; l'ancien /cgi/search.pl est souvent saturé (503)
      const url = "https://search.openfoodfacts.org/search?page_size=20&langs=fr"
        + "&fields=code,product_name,product_name_fr,brands,nutriments,serving_quantity&q="
        + encodeURIComponent(`(${q}) AND nutriments.energy-kcal_100g:>0`);
      const r = await fetch(url, { signal: offAbort.signal });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      const kcalOf = (n = {}) => n["energy-kcal_100g"] ?? (n["energy-kj_100g"] ?? n["energy_100g"]) / 4.184;
      const brand = (b) => String(Array.isArray(b) ? b[0] || "" : (b || "").split(",")[0]).replace(/^[a-z]{2}:/, "").trim().replace(/^./, (c) => c.toUpperCase());
      const seen = new Set();
      offResults = (j.hits || []).map((p) => ({
        nom: String(p.product_name_fr || p.product_name || "").trim().replace(/^./, (c) => c.toUpperCase()), marque: brand(p.brands),
        k100: Math.round(kcalOf(p.nutriments)), portion: Math.round(Number(p.serving_quantity)) || null, off: true,
        p100: Number.isFinite(Number(p.nutriments?.proteins_100g)) ? r1(Math.min(100, Math.max(0, Number(p.nutriments.proteins_100g)))) : null,
      })).filter((p) => {
        const k = norm(p.nom + "|" + p.marque);
        if (!p.nom || !p.marque || (p.nom.match(/[a-zà-ÿ]/gi) || []).length < 3 || !(p.k100 > 0 && p.k100 <= 900) || seen.has(k)) return false;
        seen.add(k); return true;
      }).slice(0, 8);
      offState = "done";
    } catch (e) { if (e.name === "AbortError") return; offState = "error"; }
    if (draft && $("#food-q").value.trim() === q) renderResults();
  }, 600);
}

let showAllFoods = false;
$("#food-q").addEventListener("input", () => {
  const q = $("#food-q").value.trim();
  showAllFoods = false;
  searchOFF(q);
  renderResults();
});

// Récents : derniers aliments choisis (avec kcal/100 g), sans doublon
function recents() {
  const seen = new Set(), out = [];
  for (const m of [...state.meals].sort((a, b) => b.at - a.at)) for (const it of m.items) {
    if (!it.k100 || seen.has(it.nom)) continue;
    seen.add(it.nom); out.push(it);
    if (out.length >= 8) return out;
  }
  return out;
}

function foodRow(label, meta, onPick, extra = "") {
  const row = document.createElement("div");
  row.className = "food-row";
  row.setAttribute("role", "button"); row.tabIndex = 0;
  row.innerHTML = `<div class="grow"><div class="nm">${label}</div><div class="meta">${meta}</div></div>${extra}<span class="add" aria-hidden="true">${ic("circle-plus")}</span>`;
  row.setAttribute("aria-label", "Ajouter " + row.querySelector(".nm").textContent);
  row.addEventListener("click", (e) => { if (!e.target.closest(".x")) onPick(); });
  row.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target === row) { e.preventDefault(); onPick(); } });
  return row;
}
function section(box, icon, title) {
  const h = document.createElement("div"); h.className = "res-title"; h.innerHTML = ic(icon) + title; box.appendChild(h);
  const list = document.createElement("div"); box.appendChild(list); return list;
}

function renderResults() {
  const box = $("#food-results"); box.innerHTML = "";
  const q = $("#food-q").value.trim();
  if (!q && draft?.editId) {
    box.innerHTML = `<div class="res-empty">Cherche un aliment pour l'ajouter à ce repas.</div>`;
    return;
  }
  if (!q) {
    // Pas de recherche : favoris puis récents
    if (state.favorites.length) {
      const list = section(box, "star", "Mes repas favoris");
      for (const f of state.favorites) {
        const row = foodRow(esc(f.title), `${f.items.length} aliment${f.items.length > 1 ? "s" : ""} · ${f.kcal} kcal`, () => addFavorite(f),
          `<button class="btn btn-ghost btn-icon x" aria-label="Retirer ${esc(f.title)} des favoris">${ic("x")}</button>`);
        row.querySelector(".x").onclick = () => {
          const i = state.favorites.indexOf(f);
          state.favorites.splice(i, 1); save(); renderResults();
          toast("Retiré des favoris", "star-off", () => { state.favorites.splice(i, 0, f); save(); renderResults(); });
        };
        list.appendChild(row);
      }
    }
    const rm = recentMeals();
    if (rm.length) {
      const list = section(box, "repeat", "Refaire un repas");
      for (const m of rm) {
        const time = new Date(m.at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
        list.appendChild(foodRow(esc(m.title), `${dayWord(m)} ${time} · ${m.items.length} aliment${m.items.length > 1 ? "s" : ""} · ${m.kcal} kcal`, () => addFavorite(m, "repeat")));
      }
    }
    const rec = recents();
    if (rec.length) {
      const list = section(box, "history", "Aliments récents");
      for (const it of rec) list.appendChild(foodRow(esc(it.nom), `${it.g} g · ${it.kcal} kcal`, () => openQty({ nom: it.nom, k100: it.k100, p100: it.p100, defaultG: it.g })));
    }
    if (!state.favorites.length && !rec.length && !rm.length)
      box.innerHTML = `<div class="res-empty">Cherche par exemple « pâtes », « pomme » ou une marque. Tes favoris et tes aliments récents apparaîtront ici.</div>`;
    icons(); return;
  }

  const foods = searchFoods(q);
  const list = section(box, "leaf", "Aliments");
  if (!FOODS) list.innerHTML = `<div class="res-empty">${ic("loader-circle", "spin")} Chargement de la liste…</div>`;
  else if (!foods.length) list.innerHTML = `<div class="res-empty">Aucun aliment trouvé.</div>`;
  const shown = showAllFoods ? foods : foods.slice(0, 6);
  for (const f of shown) list.appendChild(foodRow(esc(f.nom), `${f.k100} kcal / 100 g`, () => openQty(f)));
  if (foods.length > shown.length) {
    const more = document.createElement("button");
    more.className = "btn btn-ghost btn-sm"; more.style.paddingLeft = "0";
    more.textContent = `Voir plus (${foods.length - shown.length})`;
    more.onclick = () => { showAllFoods = true; renderResults(); };
    box.appendChild(more);
  }

  const plist = section(box, "shopping-basket", "Produits de marque");
  if (offState === "loading") plist.innerHTML = `<div class="res-empty">${ic("loader-circle", "spin")} Recherche sur Open Food Facts…</div>`;
  else if (offState === "error") plist.innerHTML = `<div class="res-empty">Recherche indisponible (connexion ?).</div>`;
  else if (offState === "done" && !offResults.length) plist.innerHTML = `<div class="res-empty">Aucun produit avec ses calories. Utilise la saisie libre en bas.</div>`;
  else if (offState === "idle") plist.innerHTML = `<div class="res-empty">Tape au moins 3 lettres.</div>`;
  for (const p of offResults) {
    const flat = (x) => norm(x).replace(/[^a-z0-9]/g, "");
    const showBrand = p.marque && flat(p.marque) !== flat(p.nom);
    const label = esc(p.nom) + (showBrand ? ` <span class="meta" style="display:inline">· ${esc(p.marque)}</span>` : "");
    plist.appendChild(foodRow(label, `${p.k100} kcal / 100 g${p.portion ? ` · portion ${p.portion} g` : ""}`,
      () => openQty({ nom: showBrand ? `${p.nom} (${p.marque})` : p.nom, k100: p.k100, p100: p.p100, portion: p.portion })));
  }
  icons();
}

// ---------- Choix de la quantité ----------
let qtyFood = null;
function openQty(f) {
  qtyFood = f;
  const g0 = f.defaultG || f.portion || (f.k100 > 400 ? 10 : 100); // aliments gras (beurre, huile…) : 10 g par défaut
  const chips = [...(f.portion ? [[`1 portion (${f.portion} g)`, f.portion]] : []), ...(f.k100 > 400 ? [5, 10, 20, 30, 50] : [50, 100, 125, 150, 200, 300]).map((g) => [`${g} g`, g])];
  const p = $("#qty-panel");
  p.innerHTML = `
    <div class="row" style="align-items:flex-start">
      <div class="grow"><div class="nm">${esc(f.nom)}</div><div class="meta">${f.k100} kcal / 100 g</div></div>
      <button class="btn btn-ghost btn-icon" id="qty-close" aria-label="Fermer">${ic("x")}</button>
    </div>
    <div class="chips">${chips.map(([l, g]) => `<button class="chip" data-g="${g}">${l}</button>`).join("")}</div>
    <div class="row">
      <input type="number" inputmode="numeric" id="qty-g" value="${g0}" min="1" aria-label="Quantité en grammes"><span class="meta">g</span>
      <div class="grow kcal" style="text-align:right;font-size:17px"><span id="qty-kcal"></span> kcal</div>
      <button class="btn btn-primary btn-sm" id="qty-add">Ajouter</button>
    </div>`;
  p.classList.remove("hidden");
  const gIn = $("#qty-g");
  const upd = () => {
    const g = Math.max(0, Number(gIn.value) || 0);
    $("#qty-kcal").textContent = Math.round(f.k100 * g / 100);
    p.querySelectorAll(".chip").forEach((c) => { const on = Number(c.dataset.g) === g; c.classList.toggle("on", on); c.setAttribute("aria-pressed", String(on)); });
  };
  gIn.oninput = upd; upd();
  p.querySelectorAll(".chip").forEach((c) => (c.onclick = () => { gIn.value = c.dataset.g; upd(); }));
  $("#qty-close").onclick = cancelQty;
  $("#qty-add").onclick = () => {
    const g = Math.round(Number(gIn.value) || 0);
    if (!(g > 0)) { toast("Indique une quantité en grammes", "circle-alert"); return gIn.focus(); }
    const p100 = f.p100 ?? f.p; // Ciqual : f.p ; Open Food Facts et récents : f.p100
    draft.items.push({ nom: f.nom, g, kcal: Math.round(f.k100 * g / 100), k100: f.k100, ...(p100 != null ? { p100, prot: r1(p100 * g / 100) } : {}) });
    closeQty();
    $("#food-q").value = ""; searchOFF(""); renderResults();
    renderItems();
    $("#food-q").focus(); // enchaîner l'aliment suivant sans retoucher le champ
    navigator.vibrate?.(10);
    toast(`Ajouté : ${f.nom.split(",")[0]}`, "plus");
  };
  icons();
  p.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" });
}
function closeQty() { qtyFood = null; $("#qty-panel").classList.add("hidden"); $("#qty-panel").innerHTML = ""; }
// Fermer le panneau avec × vide aussi la recherche (sinon la recherche suivante se colle à l'ancienne)
function cancelQty() { closeQty(); $("#food-q").value = ""; searchOFF(""); renderResults(); }

// Ajoute tous les aliments d'un favori ou d'un repas récent (une touche)
function addFavorite(f, icon = "star") {
  if (addFavorite.last === f && Date.now() - addFavorite.at < 1500) return; // double touche
  addFavorite.last = f; addFavorite.at = Date.now();
  const wasEmpty = !draft.items.length;
  for (const it of f.items) draft.items.push({ ...it });
  if (wasEmpty && !$("#meal-title").value.trim() && !MEAL_TYPES.includes(f.title)) $("#meal-title").value = f.title;
  if (wasEmpty && f.type) setMealType(f.type);
  renderItems();
  toast(`Ajouté : ${f.title}`, icon);
}
// Les 3 derniers repas différents (hors celui qu'on modifie)
function recentMeals() {
  const seen = new Set(), out = [];
  const favSigs = new Set(state.favorites.map((f) => f.items.map((i) => i.nom + i.kcal).join("|")));
  for (const m of [...state.meals].sort((a, b) => b.at - a.at)) {
    if (draft?.editId === m.id) continue;
    const sig = m.items.map((i) => i.nom + i.kcal).join("|");
    if (seen.has(sig) || favSigs.has(sig)) continue;
    seen.add(sig); out.push(m);
    if (out.length >= 3) break;
  }
  return out;
}
function dayWord(m) {
  const d = m.day, t = today();
  if (d === t) return "aujourd'hui";
  if (d === key(addDays(new Date(), -1))) return "hier";
  return new Date(d + "T12:00").toLocaleDateString("fr-FR", { weekday: "long" });
}

// ---------- Aliments du repas en cours ----------
function renderItems() {
  const box = $("#items"); box.innerHTML = "";
  if (!draft.items.length) box.innerHTML = `<div class="res-empty">Aucun aliment pour l'instant.</div>`;
  else box.innerHTML = `<div class="item item-head"><span>Aliment</span><span>g</span><span>kcal</span><span></span></div>`;
  draft.items.forEach((it, i) => {
    const row = document.createElement("div");
    row.className = "item";
    // Nom en texte lisible (2 lignes) ; champ modifiable seulement pour la saisie libre
    const nameHtml = it.custom
      ? `<input class="it-name" value="${esc(it.nom)}" placeholder="Aliment" aria-label="Nom de l'aliment">`
      : `<div class="it-nm">${esc(it.nom)}</div>`;
    row.innerHTML = `
      ${nameHtml}
      <input type="number" inputmode="numeric" class="it-g" value="${it.g || ""}" placeholder="–" min="0" ${it.k100 ? "" : "disabled"} aria-label="Grammes">
      <input type="number" inputmode="numeric" class="it-k" value="${it.kcal || ""}" placeholder="0" min="0" aria-label="kcal">
      <button class="btn btn-ghost btn-icon" aria-label="Retirer ${esc(it.nom || "cet aliment")}">${ic("x")}</button>`;
    const nameIn = row.querySelector(".it-name"), gIn = row.querySelector(".it-g"), kcalIn = row.querySelector(".it-k");
    if (nameIn) nameIn.oninput = () => { it.nom = nameIn.value; };
    for (const el of [gIn, kcalIn]) el.addEventListener("focus", () => el.select());
    gIn.oninput = () => { it.g = Math.max(0, Math.round(Number(gIn.value) || 0)); it.kcal = Math.round(it.k100 * it.g / 100); if (it.p100 != null) it.prot = r1(it.p100 * it.g / 100); kcalIn.value = it.kcal; updateTotal(); };
    kcalIn.oninput = () => {
      it.kcal = Math.max(0, Math.round(Number(kcalIn.value) || 0));
      if (Number(kcalIn.value) < 0) kcalIn.value = it.kcal || "";
      updateTotal();
    };
    row.querySelector("button").onclick = () => { draft.items.splice(i, 1); renderItems(); };
    box.appendChild(row);
  });
  updateTotal();
  icons();
}
function updateTotal() { const t = draft.items.reduce((s, i) => s + (Number(i.kcal) || 0), 0); $("#analysis-total").textContent = t; $("#save-total").textContent = t.toLocaleString("fr-FR"); const p = Math.round(draft.items.reduce((s, i) => s + (Number(i.prot) || 0), 0)); $("#analysis-prot").textContent = p ? ` · ${p} g de protéines` : ""; }
$("#add-item").onclick = () => {
  draft.items.push({ nom: "", kcal: 0, custom: true }); renderItems();
  const ins = $("#items").querySelectorAll(".item"); ins[ins.length - 1]?.querySelector("input")?.focus();
};
$("#analysis-cancel").onclick = () => closeAnalysis();
$("#analysis-save2").onclick = () => $("#analysis-save").click();
$("#analysis-save").onclick = () => {
  const items = draft.items.filter((i) => i.nom.trim() || i.kcal).map(({ custom, ...i }) => ({ ...i, nom: i.nom.trim() || "Aliment", kcal: Number(i.kcal) || 0 }));
  if (!items.length) return toast("Ajoute au moins un aliment", "circle-alert");
  const kcal = items.reduce((s, i) => s + i.kcal, 0);
  const custom = $("#meal-title").value.trim();
  const type = draft.type || autoTitle();
  const title = custom || type;
  const editing = draft.editId && state.meals.find((m) => m.id === draft.editId);
  if (editing) Object.assign(editing, { title, type, items, kcal });
  else state.meals.push({ id: uid(), day: today(), at: Date.now(), title, type, items, kcal, thumb: draft.thumb });
  if ($("#fav-toggle").checked) {
    const favTitle = custom ? custom
      : `${type} · ${items[0].nom.split(/[,(]/)[0].trim()}${items.length > 1 ? ` + ${items.length - 1}` : ""}`;
    state.favorites = state.favorites.filter((f) => norm(f.title) !== norm(favTitle));
    state.favorites.unshift({ id: uid(), title: favTitle, items: items.map((i) => ({ ...i })), kcal });
  }
  save();
  closeAnalysis(false);
  renderFood();
  if (!editing && mealHabitOn() && state.meals.filter((m) => m.day === today()).length === 1 && celebrateIfPerfect()) return;
  toast(editing ? "Repas modifié" : `+${kcal} kcal enregistrées`);
};

// --- appel Claude (vision) ---
const MEAL_SCHEMA = {
  type: "object",
  properties: {
    titre: { type: "string", description: "Nom court du repas, en français" },
    aliments: {
      type: "array",
      items: {
        type: "object",
        properties: {
          nom: { type: "string" },
          quantite: { type: "string", description: "Portion estimée, ex. '150 g' ou '1 bol'" },
          kcal: { type: "integer" },
          proteines: { type: "integer", description: "Protéines en grammes pour cette portion" },
        },
        required: ["nom", "quantite", "kcal", "proteines"],
        additionalProperties: false,
      },
    },
    confiance: { type: "string", enum: ["faible", "moyenne", "elevee"] },
  },
  required: ["titre", "aliments", "confiance"],
  additionalProperties: false,
};

let AnthropicMod = null;
async function estimateCalories(base64Jpeg) {
  if (!AnthropicMod) AnthropicMod = (await import("https://esm.sh/@anthropic-ai/sdk@1.15.0")).default;
  const Anthropic = AnthropicMod;
  // Usage perso uniquement : la clé est sur l'appareil de l'utilisateur, jamais dans le code publié.
  const client = new Anthropic({ apiKey: state.settings.apiKey, dangerouslyAllowBrowser: true });
  try {
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: { type: "json_schema", schema: MEAL_SCHEMA } },
      system:
        "Tu es un nutritionniste. À partir d'une photo de repas, identifie chaque aliment visible, " +
        "estime la portion à partir des indices visuels (taille de l'assiette, couverts, emballages) " +
        "et donne les kcal de chaque aliment. Pense aux sauces, huiles et boissons visibles. " +
        "Si la photo ne montre pas de nourriture, renvoie une liste vide avec confiance 'faible'. Réponds en français.",
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: base64Jpeg } },
          { type: "text", text: "Estime les calories de ce repas." },
        ],
      }],
    });
    if (response.stop_reason === "refusal") throw Object.assign(new Error("refusal"), { userMessage: "Claude n'a pas pu analyser cette photo. Saisis le repas à la main." });
    const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    return JSON.parse(text);
  } catch (err) {
    if (err.userMessage) throw err;
    if (err instanceof Anthropic.AuthenticationError) err.userMessage = "Clé API refusée. Vérifie-la dans Réglages.";
    else if (err instanceof Anthropic.RateLimitError) err.userMessage = "Trop de requêtes, réessaie dans une minute.";
    else if (err instanceof Anthropic.APIStatusError && err.status === 400 && /credit/i.test(err.message)) err.userMessage = "Plus de crédit sur ton compte Claude API.";
    else if (err instanceof Anthropic.APIConnectionError) err.userMessage = "Pas de connexion internet.";
    throw err;
  }
}

// --- fournisseur d'IA pour la photo ---
const aiProvider = () => state.settings.ai || (state.settings.apiKey && !state.settings.geminiKey ? "claude" : "gemini");
const aiKey = () => (aiProvider() === "gemini" ? state.settings.geminiKey : state.settings.apiKey) || "";
const aiName = () => (aiProvider() === "gemini" ? "Gemini" : "Claude");

// La réponse d'une IA est une donnée extérieure : on la valide et on la borne avant de l'afficher.
function cleanMeal(data) {
  const txt = (v, max) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
  const aliments = (Array.isArray(data?.aliments) ? data.aliments : []).slice(0, 25)
    .map((a) => ({ nom: txt(a?.nom, 80), quantite: txt(a?.quantite, 40), kcal: Math.min(5000, Math.max(0, Math.round(Number(a?.kcal) || 0))), prot: Math.min(500, Math.max(0, Math.round(Number(a?.proteines) || 0))) }))
    .filter((a) => a.nom);
  if (!aliments.length) throw Object.assign(new Error("empty"), { userMessage: "Aucun aliment détecté sur la photo." });
  const confiance = ["faible", "moyenne", "elevee"].includes(data?.confiance) ? data.confiance : "faible";
  return { titre: txt(data?.titre, 60), aliments, confiance };
}

// --- appel Gemini (vision), API REST officielle generateContent ---
// La clé part dans un en-tête (jamais dans l'adresse, qui peut finir dans des journaux).
// Offre gratuite. Si un modèle est saturé (503/500) ou introuvable (404), on passe au suivant ; puis 2e tour après une courte pause.
const GEMINI_MODELS = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite"];
const GEMINI_TRIES = [...GEMINI_MODELS, ...GEMINI_MODELS];
const geminiBusy = (st) => st === 404 || st === 429 || st === 500 || st === 503 || st === 504; // 429 : quota propre à chaque modèle
const busyMsg = (st) => st === 429 ? "Limite gratuite de Gemini atteinte sur tous les modèles. Réessaie dans une minute (ou demain)." : "Gemini est très demandé en ce moment (offre gratuite). Réessaie dans une minute.";
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const GEMINI_SCHEMA = {
  type: "OBJECT",
  properties: {
    titre: { type: "STRING", description: "Nom court du repas, en français" },
    aliments: { type: "ARRAY", items: { type: "OBJECT", properties: {
      nom: { type: "STRING" }, quantite: { type: "STRING", description: "Portion estimée, ex. '150 g' ou '1 bol'" }, kcal: { type: "INTEGER" },
      proteines: { type: "INTEGER", description: "Protéines en grammes pour cette portion" },
    }, required: ["nom", "quantite", "kcal", "proteines"] } },
    confiance: { type: "STRING", enum: ["faible", "moyenne", "elevee"] },
  },
  required: ["titre", "aliments", "confiance"],
};
const MEAL_PROMPT = "Tu es un nutritionniste. À partir d'une photo de repas, identifie chaque aliment visible, " +
  "estime la portion à partir des indices visuels (taille de l'assiette, couverts, emballages) " +
  "et donne les kcal de chaque aliment. Pense aux sauces, huiles et boissons visibles. " +
  "Si la photo ne montre pas de nourriture, renvoie une liste vide avec confiance 'faible'. Réponds en français.";
async function estimateGemini(base64Jpeg) {
  const fail = (msg) => Object.assign(new Error(msg), { userMessage: msg });
  let lastErr;
  for (const [n, model] of GEMINI_TRIES.entries()) {
    if (n === GEMINI_MODELS.length) await pause(2500); // tous saturés : on souffle avant le 2e tour
    let res;
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": state.settings.geminiKey },
        // seule l'adresse du site est transmise à Google : permet de restreindre la clé à tracker.amartel.website
        referrerPolicy: "strict-origin", credentials: "omit", cache: "no-store",
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: MEAL_PROMPT }] },
          contents: [{ role: "user", parts: [
            { inline_data: { mime_type: "image/jpeg", data: base64Jpeg } },
            { text: "Estime les calories de ce repas." },
          ] }],
          generationConfig: { responseMimeType: "application/json", responseSchema: GEMINI_SCHEMA, temperature: 0.2 },
        }),
      });
    } catch { throw fail("Pas de connexion internet."); }
    if (geminiBusy(res.status)) { lastErr = fail(busyMsg(res.status)); continue; } // modèle suivant
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const m = String(body?.error?.message || "");
      if ((res.status === 400 && /api key/i.test(m)) || res.status === 401 || res.status === 403) throw fail("Clé Gemini refusée. Vérifie-la dans Réglages.");
      if (res.status === 429) throw fail("Limite gratuite de Gemini atteinte. Réessaie dans une minute (ou demain).");
      throw fail(`Gemini n'a pas pu analyser la photo (erreur ${res.status}${m ? ` : ${m.replace(/\s+/g, " ").slice(0, 160)}` : ""}).`);
    }
    if (body?.promptFeedback?.blockReason) throw fail("Gemini a refusé cette photo. Saisis le repas à la main.");
    const text = (body?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
    try { return JSON.parse(text); } catch { throw fail("Réponse de Gemini illisible. Réessaie."); }
  }
  throw lastErr;
}

// ---------- RÉGLAGES ----------
$("#meal-habit-toggle").addEventListener("change", (e) => { state.settings.mealHabit = e.target.checked; save(); });
function renderSettings() {
  caches?.keys().then((ks) => { const v = ks.find((k) => k.startsWith("carres-")); $("#app-version").textContent = v ? `Version ${v.replace("carres-", "")}` : ""; }).catch(() => {});
  $("#meal-habit-toggle").checked = mealHabitOn();
  $("#api-key").value = state.settings.apiKey || "";
  $("#gemini-key").value = state.settings.geminiKey || "";
  renderAiSeg();
  $("#kcal-goal").value = state.settings.kcalGoal || 2200;
  $("#prot-goal").value = state.settings.protGoal || "";
  fillCalc(); renderWeights(); renderCoachMemory();
  const box = $("#habit-admin"); box.innerHTML = state.habits.length ? "" : `<div class="empty">Aucune habitude.</div>`;
  state.habits.forEach((h, i) => {
    const row = document.createElement("div");
    row.className = "list-row";
    row.innerHTML = `<span class="dot" style="background:${h.color}"></span>
      <div class="grow">${esc(h.name)}</div>
      <button class="btn btn-ghost btn-icon" aria-label="Monter ${esc(h.name)}"${i === 0 ? " disabled style=\"opacity:.3\"" : ""}>${ic("arrow-up")}</button>
      <button class="btn btn-ghost btn-icon" aria-label="Supprimer ${esc(h.name)}" style="color:var(--danger)">${ic("trash-2")}</button>`;
    const [up, del] = row.querySelectorAll("button");
    up.onclick = () => { if (i > 0) { [state.habits[i - 1], state.habits[i]] = [state.habits[i], state.habits[i - 1]]; save(); renderSettings(); } };
    del.onclick = () => { if (confirm(`Supprimer « ${h.name} » et tous ses carrés ?`)) { state.habits.splice(i, 1); save(); renderSettings(); } };
    box.appendChild(row);
  });
  icons();
}
$("#save-settings").onclick = () => {
  state.settings.apiKey = $("#api-key").value.trim();
  state.settings.geminiKey = $("#gemini-key").value.trim();
  const asked = Number($("#kcal-goal").value) || 2200;
  state.settings.kcalGoal = Math.max(800, Math.min(6000, asked));
  if (asked !== state.settings.kcalGoal) toast(`Objectif ajusté à ${state.settings.kcalGoal} kcal (entre 800 et 6000)`, "circle-alert");
  $("#kcal-goal").value = state.settings.kcalGoal;
  const pAsk = Math.round(Number($("#prot-goal").value));
  if (pAsk > 0) state.settings.protGoal = Math.max(30, Math.min(400, pAsk)); else delete state.settings.protGoal;
  $("#prot-goal").value = state.settings.protGoal || "";
  save(); renderCalc(); if (asked === state.settings.kcalGoal) toast("Réglages enregistrés");
};
function renderAiSeg() {
  const p = aiProvider();
  document.querySelectorAll("#ai-seg button").forEach((b) => { b.classList.toggle("on", b.dataset.v === p); b.setAttribute("aria-pressed", b.dataset.v === p); });
  $("#ai-gemini").classList.toggle("hidden", p !== "gemini");
  $("#ai-claude").classList.toggle("hidden", p !== "claude");
}
$("#ai-seg").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; state.settings.ai = b.dataset.v; save(); renderAiSeg(); });
document.querySelectorAll(".key-clear").forEach((b) => b.addEventListener("click", () => {
  const field = b.dataset.k === "api-key" ? "apiKey" : "geminiKey";
  if (!state.settings[field] && !$("#" + b.dataset.k).value) return;
  if (!confirm("Effacer cette clé de l'iPhone ?")) return;
  state.settings[field] = ""; $("#" + b.dataset.k).value = ""; save(); toast("Clé effacée", "trash-2");
}));
// ---------- CALCULATEUR D'OBJECTIF ----------
// Sources (vérifiées) :
// - Métabolisme de base : Mifflin-St Jeor (1990), l'équation la plus fiable chez l'adulte
//   (Frankenfield 2005, J Am Diet Assoc : à ±10 % près pour la majorité des gens).
//   Si la masse grasse est connue : Katch-McArdle, 370 + 21,6 × masse maigre.
// - Activité : multiplicateurs usuels 1,2 / 1,375 / 1,55 / 1,725 / 1,9.
// - Sèche et skinny fat : rythme choisi (0,25 / 0,5 / 0,75 / 1 kg par semaine, défaut 0,5),
//   déficit = rythme × 7 700 / 7, plafonné à 25 % de la dépense, jamais sous le métabolisme
//   de base ni sous 1 200 kcal (femme) / 1 500 kcal (homme). Helms 2014 (JISSN) : 0,5-1 % du
//   poids par semaine garde le muscle. Skinny fat : même déficit, mais protéines plus hautes et
//   musculation 3 fois par semaine (le muscle se construit pendant que le gras part).
// - Prise propre : +10 %, bas de la fourchette 10-20 % (Iraki 2019, Sports).
// - Protéines : 1,4-2,0 g/kg (ISSN 2017), plateau vers 1,6 g/kg et jusqu'à 2,2 (Morton 2018),
//   plus en déficit (ISSN : 2,3-3,1 g/kg chez les sportifs entraînés).
// - 1 kg de graisse ≈ 7 700 kcal (approximation, pour afficher le rythme attendu).
const CALC_GOALS = {
  cut:    { label: "Sèche", prot: [2.0, 2.4], hint: "Perdre du gras en gardant le muscle." },
  recomp: { label: "Skinny fat", prot: [1.8, 2.2], hint: "Perdre le gras et construire du muscle : déficit, beaucoup de protéines et musculation 3 fois par semaine." },
  keep:   { label: "Maintien", prot: [1.4, 2.0], hint: "Garder ton poids actuel." },
  gain:   { label: "Prise", prot: [1.6, 2.2], hint: "Prise de muscle propre : petit surplus pour limiter le gras." },
};
const CALC_PACES = { 0.25: "Le plus facile à tenir.", 0.5: "Le rythme le plus conseillé.", 0.75: "Possible si tu dépenses beaucoup.", 1: "Rarement raisonnable : souvent limité par le plancher." };
function calcTarget({ sex, age, height, weight, activity, bf, goal, pace = 0.5 }) {
  const lean = bf ? weight * (1 - bf / 100) : null;
  const bmr = lean ? 370 + 21.6 * lean : 10 * weight + 6.25 * height - 5 * age + (sex === "f" ? -161 : 5);
  const tdee = bmr * activity;
  let delta = 0, capped = false;
  if (goal === "cut" || goal === "recomp") { const want = pace * 7700 / 7; capped = want > tdee * 0.25; delta = -Math.min(want, tdee * 0.25); }
  if (goal === "gain") delta = tdee * 0.10;
  // Moins de 18 ans : jamais de déficit (croissance) ; la recomposition se fait au maintien
  const minor = age < 18 && delta < 0;
  if (minor) delta = 0;
  const floor = Math.max(bmr, sex === "f" ? 1200 : 1500);
  let target = tdee + delta, floored = false;
  if (delta < 0 && target < floor) { target = Math.min(tdee, floor); floored = true; }
  const r10 = (x) => Math.round(x / 10) * 10;
  // Protéines : sur le poids, ramené à un IMC de 25 en cas de surpoids (sinon c'est surestimé).
  // En sèche avec % de gras connu : 2,3-3,1 g par kg de masse maigre (Helms 2014).
  const refW = Math.min(weight, 25 * (height / 100) ** 2);
  const [pLo, pHi] = lean && goal === "cut" ? [2.3, 3.1] : CALC_GOALS[goal].prot;
  const base = lean && goal === "cut" ? lean : refW;
  const T = r10(target), D = r10(tdee);
  return {
    bmr: r10(bmr), tdee: D, target: T, delta: T - D, floored, minor, capped: capped && !floored, noRoom: floored && T === D,
    kgWeek: ((T - D) * 7) / 7700, pctWeek: ((T - D) * 7) / 7700 / weight * 100,
    prot: [Math.round(base * pLo / 5) * 5, Math.round(base * pHi / 5) * 5],
    formula: lean ? "Katch-McArdle" : "Mifflin-St Jeor",
  };
}
const calcProfile = () => { const p = (state.settings.profile ||= { sex: "m", activity: "1.375", goal: "recomp" }); if (!(p.pace in CALC_PACES)) p.pace = 0.5; return p; };
function readCalc() {
  const p = calcProfile();
  const num = (id) => { const v = parseFloat(String($(id).value).replace(",", ".")); return Number.isFinite(v) ? v : null; };
  Object.assign(p, { age: num("#calc-age"), height: num("#calc-height"), weight: num("#calc-weight"), bf: num("#calc-bf"), activity: $("#calc-activity").value });
  save();
  return p;
}
function renderCalc() {
  const p = calcProfile();
  document.querySelectorAll("#calc-sex button").forEach((b) => { b.classList.toggle("on", b.dataset.v === p.sex); b.setAttribute("aria-pressed", b.dataset.v === p.sex); });
  document.querySelectorAll("#calc-goal button").forEach((b) => { b.classList.toggle("on", b.dataset.v === p.goal); b.setAttribute("aria-pressed", b.dataset.v === p.goal); });
  $("#calc-goal-hint").textContent = CALC_GOALS[p.goal].hint;
  const loses = p.goal === "cut" || p.goal === "recomp";
  $("#calc-pace-wrap").hidden = !loses;
  document.querySelectorAll("#calc-pace button").forEach((b) => { const on = Number(b.dataset.v) === p.pace; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
  $("#calc-pace-hint").textContent = CALC_PACES[p.pace];
  const out = $("#calc-out");
  const ok = p.age >= 15 && p.age <= 90 && p.height >= 120 && p.height <= 230 && p.weight >= 35 && p.weight <= 250;
  if (!ok) {
    out.innerHTML = (p.age || p.height || p.weight) ? `<div class="hint" style="margin:0">Renseigne un âge (15-90 ans), une taille (120-230 cm) et un poids (35-250 kg).</div>` : "";
    return;
  }
  // % de gras plausible seulement (en dessous : quasi impossible, et ça gonflerait la cible)
  const bfMin = p.sex === "f" ? 12 : 6;
  const bf = p.bf >= bfMin && p.bf <= 60 ? p.bf : null;
  const r = calcTarget({ ...p, activity: Number(p.activity), bf });
  const n = (x) => Math.abs(x).toLocaleString("fr-FR");
  const kg = Math.abs(r.kgWeek).toLocaleString("fr-FR", { maximumFractionDigits: 2 });
  const pct = Math.abs(r.pctWeek).toLocaleString("fr-FR", { maximumFractionDigits: 2 });
  const still = Math.abs(r.kgWeek) < 0.05;
  const rate = {
    cut: still ? "Poids stable" : `Environ −${kg} kg par semaine (${pct} % de ton poids)`,
    recomp: still ? "Poids stable : le gras part, le muscle se construit si tu t'entraînes" : `Environ −${kg} kg par semaine : le gras part, le muscle se construit si tu t'entraînes`,
    keep: "Poids stable",
    gain: `Au plus +${kg} kg par semaine`,
  }[p.goal];
  const adj = r.delta === 0 ? "aucun" : `${r.delta > 0 ? "+" : "−"}${n(r.delta)} kcal`;
  const warns = [];
  const plancher = p.sex === "f" ? "1 200" : "1 500";
  if (r.minor) warns.push("Moins de 18 ans : pas de déficit, le corps est encore en croissance. Cible au maintien ; parles-en à un médecin si tu veux perdre du poids.");
  else if (r.noRoom) warns.push(`Ta dépense est déjà sous le plancher de sécurité (métabolisme de base, ${plancher} kcal minimum) : pas de déficit possible. Bouger plus est la seule marge.`);
  else if (r.floored) warns.push(`Déficit réduit : on ne descend jamais sous ton métabolisme de base ni sous ${plancher} kcal.${p.goal === "cut" ? " À ce gabarit, « Skinny fat » ou plus d'activité donnera de meilleurs résultats." : ""}`);
  else if (r.capped) warns.push(`Rythme ralenti : on ne retire jamais plus de 25 % de ta dépense, sinon tu perds du muscle et la faim prend le dessus.`);
  else if (p.age < 18) warns.push("Moins de 18 ans : ces formules sont faites pour les adultes, prends le résultat comme un ordre de grandeur.");
  if (p.bf != null && !bf) warns.push(`% de masse grasse ignoré : il doit être entre ${bfMin} et 60 %.`);
  const same = r.target === Number(state.settings.kcalGoal);
  out.innerHTML = `
    <div class="calc-big"><b>${n(r.target)}</b><span>kcal par jour</span></div>
    <div class="calc-rate">${rate}</div>
    <div class="calc-rows">
      <div><span>Métabolisme de base</span><b>${n(r.bmr)} kcal</b></div>
      <div><span>Dépense du jour (maintien)</span><b>${n(r.tdee)} kcal</b></div>
      <div><span>Ajustement ${CALC_GOALS[p.goal].label.toLowerCase()}</span><b>${adj}</b></div>
      <div><span>Protéines</span><b>${r.prot[0]} à ${r.prot[1]} g</b></div>
    </div>
    ${warns.map((w) => `<div class="calc-warn">${ic("triangle-alert")}<span>${w}</span></div>`).join("")}
    <button class="btn ${same ? "btn-outline" : "btn-primary"} btn-block" id="calc-apply" type="button" style="margin-top:14px"${same ? " disabled" : ""}>${same ? `${ic("check")}C'est ton objectif actuel` : `Utiliser ${n(r.target)} kcal comme objectif`}</button>
    <div class="calc-src">Estimation (${r.formula}) juste à ±10 % pour la plupart des gens. Pèse-toi 3 à 4 matins par semaine : si au bout de 2 à 3 semaines la tendance ne suit pas, ajuste de 100 à 150 kcal.</div>`;
  icons();
  $("#calc-apply").onclick = () => {
    const prev = state.settings.kcalGoal, prevP = state.settings.protGoal;
    state.settings.kcalGoal = r.target; state.settings.protGoal = r.prot[0]; save();
    $("#kcal-goal").value = r.target; $("#prot-goal").value = r.prot[0]; renderFood(); renderCalc();
    toast(`Objectif : ${n(r.target)} kcal et ${r.prot[0]} g de protéines`, "target", () => {
      state.settings.kcalGoal = prev; if (prevP) state.settings.protGoal = prevP; else delete state.settings.protGoal;
      save(); $("#kcal-goal").value = prev; $("#prot-goal").value = prevP || ""; renderFood(); renderCalc();
    });
  };
}
function fillCalc() {
  const p = calcProfile();
  for (const [id, k] of [["#calc-age", "age"], ["#calc-height", "height"], ["#calc-weight", "weight"], ["#calc-bf", "bf"]]) $(id).value = p[k] ?? "";
  $("#calc-activity").value = p.activity;
  renderCalc();
}
["#calc-age", "#calc-height", "#calc-weight", "#calc-bf"].forEach((id) => $(id).addEventListener("input", () => { readCalc(); renderCalc(); }));
$("#calc-activity").addEventListener("change", () => { readCalc(); renderCalc(); });
$("#calc-sex").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; calcProfile().sex = b.dataset.v; save(); renderCalc(); });
$("#calc-pace").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; calcProfile().pace = Number(b.dataset.v); save(); renderCalc(); });
$("#calc-goal").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; calcProfile().goal = b.dataset.v; save(); renderCalc(); });

$("#export-btn").onclick = async () => {
  const data = { ...state, settings: { ...state.settings, apiKey: "", geminiKey: "" } }; // jamais de clé dans l'export
  const file = new File([JSON.stringify(data)], "carres-sauvegarde.json", { type: "application/json" });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch {}
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file); a.download = file.name; a.click();
};
$("#import-input").addEventListener("change", async (e) => {
  const f = e.target.files[0]; e.target.value = "";
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (!Array.isArray(data.habits) || !Array.isArray(data.meals)) throw new Error();
    if (!confirm("Remplacer les données actuelles par ce fichier ?")) return;
    const { apiKey, geminiKey } = state.settings;
    // un fichier importé ne doit pas pouvoir injecter de code via une couleur ou une image
    for (const h of data.habits) if (!/^#[0-9a-f]{6}$/i.test(h.color)) h.color = COLORS[0];
    const okDate = (d) => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null);
    // Nettoyage en profondeur : un fichier abîmé ne doit jamais casser l'app
    const num = (v, lo, hi, def = 0) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def; };
    const txt = (v, n) => String(v ?? "").slice(0, n);
    const cleanItems = (its) => (Array.isArray(its) ? its : []).filter((i) => i && typeof i === "object").slice(0, 40).map((i) => ({
      nom: txt(i.nom, 120) || "Aliment", kcal: num(i.kcal, 0, 9999), ...(i.g != null ? { g: num(i.g, 0, 5000) } : {}), ...(i.k100 != null ? { k100: num(i.k100, 0, 1000) } : {}),
      ...(i.prot != null && Number.isFinite(Number(i.prot)) ? { prot: Math.min(500, Math.max(0, Math.round(Number(i.prot) * 10) / 10)) } : {}),
      ...(i.p100 != null && Number.isFinite(Number(i.p100)) ? { p100: Math.min(100, Math.max(0, Math.round(Number(i.p100) * 10) / 10)) } : {}),
    }));
    data.habits = data.habits.filter((x) => x && typeof x === "object").map((x) => ({ ...x, id: String(x.id || uid()), name: txt(x.name, 40) || "Habitude",
      done: Object.fromEntries(Object.keys(x.done && typeof x.done === "object" ? x.done : {}).filter(okDate).map((k) => [k, 1])) }));
    data.meals = data.meals.filter((m) => m && okDate(m.day)).map((m) => { const items = cleanItems(m.items); return { ...m, id: String(m.id || uid()), title: txt(m.title, 60),
      type: MEAL_TYPES.includes(m.type) ? m.type : undefined, at: num(m.at, 0, 4e12, Date.now()), items, kcal: items.reduce((a, i) => a + i.kcal, 0) }; });
    data.favorites = (Array.isArray(data.favorites) ? data.favorites : []).filter((f) => f && typeof f === "object").map((f) => {
      const items = cleanItems(f.items); return { ...f, id: String(f.id || uid()), title: txt(f.title, 60), items, kcal: items.reduce((a, i) => a + i.kcal, 0) }; });
    const st = data.settings && typeof data.settings === "object" ? data.settings : {};
    st.kcalGoal = num(st.kcalGoal, 800, 6000, 2200);
    if (st.profile && typeof st.profile === "object") {
      const p = st.profile, n = (v, lo, hi) => (Number(v) >= lo && Number(v) <= hi ? Number(v) : null);
      st.profile = { sex: p.sex === "f" ? "f" : "m", goal: p.goal in CALC_GOALS ? p.goal : "recomp", activity: ["1.2", "1.375", "1.55", "1.725", "1.9"].includes(String(p.activity)) ? String(p.activity) : "1.375",
        age: n(p.age, 15, 90), height: n(p.height, 120, 230), weight: n(p.weight, 35, 250), bf: n(p.bf, 3, 60) };
    } else delete st.profile;
    data.settings = st;
    data.chores = (Array.isArray(data.chores) ? data.chores : []).filter((c) => c && typeof c.name === "string").map((c) => ({
      id: String(c.id || uid()), name: c.name.slice(0, 40), every: Math.min(365, Math.max(0, Math.round(Number(c.every) || 0))),
      last: okDate(c.last), due: okDate(c.due), icon: c.icon in CHORE_ICONS ? c.icon : "calendar-check",
      history: (Array.isArray(c.history) ? c.history : []).map(okDate).filter(Boolean).sort().slice(-100), ...(okDate(c.snooze) ? { snooze: okDate(c.snooze) } : {}),
    }));
    data.weights = (Array.isArray(data.weights) ? data.weights : []).filter((w) => okDate(w?.date) && Number(w.kg) >= 30 && Number(w.kg) <= 300)
      .map((w) => ({ date: w.date, kg: Math.round(Number(w.kg) * 10) / 10 })).sort((x, y) => x.date.localeCompare(y.date)).slice(-400);
    const str = (v, n) => String(v ?? "").slice(0, n);
    data.coach = {
      messages: (Array.isArray(data.coach?.messages) ? data.coach.messages : []).slice(-60).map((m) => ({ role: m?.role === "user" ? "user" : "ai", text: str(m?.text, 3000), at: Number(m?.at) || 0 })),
      memory: (Array.isArray(data.coach?.memory) ? data.coach.memory : []).slice(-30).map((m) => ({ text: str(m?.text, 160), at: okDate(m?.at), ...(m?.pinned ? { pinned: true } : {}) })).filter((m) => m.text),
    };
    if (data.settings) data.settings.aboutMe = str(data.settings.aboutMe, 800);
    const okTs = (t) => (Number.isFinite(t) && t > 1.5e12 && t < Date.now() + 864e5 ? t : null);
    data.fast = { start: okTs(data.fast?.start), goal: FAST_GOALS.includes(data.fast?.goal) ? data.fast.goal : 16 };
    data.fasts = (Array.isArray(data.fasts) ? data.fasts : []).filter((x) => okTs(x?.start) && okTs(x?.end) && x.end > x.start)
      .slice(-200).map((x) => ({ start: x.start, end: x.end, goal: FAST_GOALS.includes(x.goal) ? x.goal : 16 }));
    data.choreArchive = (Array.isArray(data.choreArchive) ? data.choreArchive : []).filter((a) => a && typeof a.name === "string").slice(0, 12).map((a) => ({
      name: a.name.slice(0, 40), every: Math.min(365, Math.max(0, Math.round(Number(a.every) || 0))), icon: a.icon in CHORE_ICONS ? a.icon : "calendar-check", at: okDate(a.at),
    }));
    for (const m of data.meals) if (m.thumb && !/^data:image\/(jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(m.thumb)) delete m.thumb;
    Object.assign(state, data);
    state.settings = { ...data.settings, apiKey, geminiKey };
    save(); render(); toast("Données importées");
  } catch { toast("Fichier invalide"); }
});

// ---------- style (Apple / Liquid Glass / Pro blanc) ----------
const THEME_BG = { apple: "#f2f2f7", glass: "#f4f5f9", pro: "#ffffff" };
// Style Apple : la zone de l heure (barre d état) prend la teinte du haut du dégradé de chaque onglet,
// pour que la couleur monte jusqu à l encoche. Une fois la petite barre de titre affichée, on revient au gris.
const TAB_TINT = { habits: "#b8e2d7", food: "#f5ccc2", chores: "#d0d7ee", fast: "#f5e3bc", coach: "#d2d3f5", settings: "#c5d2f4" };
function updateStatusTint() {
  const t = document.documentElement.dataset.theme, tab = document.documentElement.dataset.tab;
  const compact = document.getElementById("compact-bar")?.classList.contains("show");
  const dark = t === "apple" && document.documentElement.dataset.dark;
  document.querySelector("meta[name=\"theme-color\"]").content = dark ? "#000000" : t === "apple" && !compact && TAB_TINT[tab] ? TAB_TINT[tab] : THEME_BG[t] || THEME_BG.apple;
}
// Apparence : Auto (suit l'iPhone) / Clair / Sombre. Rangée à part comme le style, pour être lue avant l'affichage.
const darkMQ = matchMedia("(prefers-color-scheme: dark)");
function applyAppearance(mode) {
  if (!["auto", "light", "dark"].includes(mode)) mode = "auto";
  localStorage.setItem("carres-appearance", mode);
  const dark = mode === "dark" || (mode === "auto" && darkMQ.matches);
  if (dark) document.documentElement.dataset.dark = "1"; else delete document.documentElement.dataset.dark;
  document.querySelectorAll("#appearance-seg button").forEach((b) => { b.classList.toggle("on", b.dataset.a === mode); b.setAttribute("aria-pressed", String(b.dataset.a === mode)); });
  updateStatusTint();
}
darkMQ.addEventListener?.("change", () => applyAppearance(localStorage.getItem("carres-appearance") || "auto"));
document.querySelectorAll("#appearance-seg button").forEach((b) => (b.onclick = () => applyAppearance(b.dataset.a)));
function applyTheme(t) {
  if (!THEME_BG[t]) t = "apple";
  document.documentElement.dataset.theme = t;
  localStorage.setItem("carres-theme", t);
  document.querySelectorAll("#theme-seg button").forEach((b) => { b.classList.toggle("on", b.dataset.theme === t); b.setAttribute("aria-pressed", String(b.dataset.theme === t)); });
  // Le mode sombre n existe que pour le style Apple : le choix Apparence n apparaît qu avec lui
  document.getElementById("appearance-box")?.classList.toggle("hidden", t !== "apple");
  updateStatusTint();
}
document.querySelectorAll("#theme-seg button").forEach((b) => (b.onclick = () => applyTheme(b.dataset.theme)));
applyTheme(document.documentElement.dataset.theme);
applyAppearance(localStorage.getItem("carres-appearance") || "auto");

// Clavier ouvert (saisie dans un champ texte) : on cache la barre d'onglets,
// sinon iOS la fait remonter au-dessus du clavier, au milieu de l'écran.
const isTyping = (el) => el && (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && !["checkbox", "radio", "button", "file", "range", "color"].includes(el.type)));
document.addEventListener("focusin", (e) => { if (isTyping(e.target)) document.body.classList.add("typing"); });
document.addEventListener("focusout", () => setTimeout(() => { if (!isTyping(document.activeElement)) document.body.classList.remove("typing"); }, 50));
// Au défilement : la barre d'onglets se cache en descendant, revient en remontant,
// et (style Apple) le gros titre laisse place à une petite barre de titre floutée.
let lastY = 0;
window.addEventListener("scroll", () => {
  const y = window.scrollY, nav = $("nav");
  if (y > lastY + 6 && y > 80) nav.classList.add("away");
  else if (y < lastY - 6 || y < 80) nav.classList.remove("away");
  const bar = $("#compact-bar");
  bar.textContent = document.querySelector("section:not(.hidden) h1")?.textContent || "";
  const was = bar.classList.contains("show");
  bar.classList.toggle("show", y > 48);
  if (was !== y > 48) updateStatusTint();
  lastY = y;
}, { passive: true });

// ---------- rendu ----------
function render() {
  if (!$("#tab-habits").classList.contains("hidden")) renderHabits();
  if (!$("#tab-food").classList.contains("hidden")) renderFood();
  if (!$("#tab-chores").classList.contains("hidden")) renderChores(); else updateChoresBadge();
  if (!$("#tab-fast").classList.contains("hidden")) renderFast();
  if (!$("#tab-coach").classList.contains("hidden")) renderCoach();
  if (!$("#tab-settings").classList.contains("hidden")) renderSettings();
}
render();
document.addEventListener("visibilitychange", () => { if (!document.hidden) render(); }); // nouveau jour au réveil
// App restée ouverte à l'écran au passage de minuit : on redessine pour le nouveau jour
(function atMidnight() {
  const next = new Date(); next.setHours(24, 0, 2, 0);
  setTimeout(() => { render(); atMidnight(); }, next - Date.now());
})();
window.addEventListener("resize", render);

if ("serviceWorker" in navigator) {
  // Nouvelle version installée pendant que l'app est ouverte : on recharge une fois pour l'utiliser tout de suite
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((r) => {
    r.update().catch(() => {});
    document.addEventListener("visibilitychange", () => { if (!document.hidden) r.update().catch(() => {}); }); // vérifie à chaque retour dans l'app
  }).catch(() => {});
}
navigator.storage?.persist?.().catch(() => {});
