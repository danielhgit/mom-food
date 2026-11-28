/* צלחת — screens. Each view renders into #view and wires its own delegated
   listeners on VIEW (the router clears them between screens). */

const ROUTES = {
  '': () => viewDay(today()),
  day: (p) => viewDay(p[1] || today()),
  add: viewAdd,
  recipes: viewRecipes,
  recipe: viewRecipe,
  meal: viewMeal,
  progress: viewProgress,
  history: viewHistory,
  insights: viewInsights,
  more: viewMore,
  settings: viewSettings,
  backup: viewBackup,
  setup: viewSetup,
  guide: viewGuide,
  requests: viewRequests,
};

/* ================= shared context ================= */
async function loadContext() {
  const t = today();
  const [weights, measurements, days, recent] = await Promise.all([
    DB.all('weights'), DB.all('measurements'), DB.all('days'),
    DB.range('entries', 'date', C.addDays(t, -120), t),
  ]);
  const totals = C.dayTotals(recent);
  const closedSet = C.closedDates(days);
  const kg = C.kgNow(APP.profile, weights, t);
  const target = C.targetFor(APP.profile, kg, t);
  const pGoal = C.proteinTarget(APP.profile, kg);
  return { t, weights, measurements, days, recent, totals, closedSet, kg, target, pGoal };
}
function portionGrams(f) {
  if (f.lastPortion && f.lastPortion.grams) return f.lastPortion.grams * (f.lastPortion.count || 1);
  return f.lastGrams || 100;
}
function shortName(name) { return String(name).split(',')[0]; }
/* "דג סלמון אפוי ללא תוספת שומן בבישול" → "דג סלמון אפוי" for tight spots. */
function compactName(name) {
  const words = shortName(name).trim().split(/\s+/);
  return words.length > 3 ? words.slice(0, 3).join(' ') : words.join(' ');
}
function ringSvg(pct, color) {
  const r = 62, c = 2 * Math.PI * r, p = Math.min(1, Math.max(0, pct));
  return `<svg viewBox="0 0 150 150" aria-hidden="true">
    <circle cx="75" cy="75" r="${r}" fill="none" stroke="var(--inset)" stroke-width="13"/>
    ${p > 0 ? `<circle class="arc" cx="75" cy="75" r="${r}" fill="none" stroke="${color}" stroke-width="13" stroke-linecap="round" stroke-dasharray="${(c * p).toFixed(1)} ${c.toFixed(1)}"/>` : ''}
  </svg>`;
}
/* After she logs something, the ring and the protein bar grow from what they
   showed before to the new value, so she sees what the food added. The first
   look at a day is drawn still, and so is everything under reduced motion. */
let lastMeters = null;
function growMeters(date, ring, prot) {
  const before = lastMeters && lastMeters.date === date ? lastMeters : null;
  lastMeters = { date, ring, prot };
  if (!before || reducedMotion()) return;
  const ease = 'cubic-bezier(.2,.8,.2,1)';
  const arc = VIEW.querySelector('.hero .ring .arc');
  if (arc && before.ring !== ring) {
    const c = 2 * Math.PI * 62, to = arc.getAttribute('stroke-dasharray');
    arc.setAttribute('stroke-dasharray', `${(c * Math.min(1, Math.max(0, before.ring))).toFixed(1)} ${c.toFixed(1)}`);
    void arc.getBoundingClientRect();
    arc.style.transition = `stroke-dasharray .6s ${ease}`;
    arc.setAttribute('stroke-dasharray', to);
  }
  const bar = VIEW.querySelector('.hero .bar > div');
  if (bar && before.prot !== prot) {
    const to = bar.style.width;
    bar.style.width = Math.min(100, before.prot * 100) + '%';
    void bar.offsetWidth;
    bar.style.transition = `width .6s ${ease}`;
    bar.style.width = to;
  }
}
/* The input lives in the page while the camera is open: on Android the camera
   is a separate app, and a detached input can be garbage-collected before the
   photo comes back, so 'change' never fires and nothing happens (worked on
   iPhone, failed on her Samsung). camera:false opens the gallery instead, for
   a photo taken with the phone's own camera app. */
function pickImage({ camera = true } = {}) {
  return new Promise((resolve) => {
    const old = document.getElementById('imgpick');
    if (old) old.remove();
    const inp = document.createElement('input');
    inp.id = 'imgpick'; inp.type = 'file'; inp.accept = 'image/*';
    if (camera) inp.setAttribute('capture', 'environment');
    inp.style.cssText = 'position:fixed;left:-9999px;width:1px;height:1px;opacity:0';
    document.body.appendChild(inp);
    let done = false;
    const finish = (file) => { if (done) return; done = true; inp.remove(); resolve(file); };
    inp.onchange = () => finish(inp.files && inp.files[0] ? inp.files[0] : null);
    inp.addEventListener('cancel', () => finish(null));
    inp.click();
  });
}

/* ================= today / day ================= */
async function viewDay(date) {
  const ctx = await loadContext();
  if (date > ctx.t) { location.replace('#/'); return; }
  const isToday = date === ctx.t;
  const entries = (await DB.byIndex('entries', 'date', date)).sort((a, b) => (a.time < b.time ? -1 : 1));
  const dayRec = ctx.days.find((d) => d.date === date);
  const closed = !!(dayRec && dayRec.closed);
  setTitle(isToday ? 'היום' : fmtDateLong(date));
  const tot = C.sum(entries);
  const target = ctx.target;
  const remaining = target - tot.k;
  const hour = new Date().getHours();
  const evening = isToday && hour >= 16 && !closed && remaining > 0;
  const dinnerLogged = entries.some((e) => e.slot === 'dinner');
  let html = '';

  /* --- first day: a single friendly pointer to the add screen --- */
  if (isToday && !closed && !entries.length && !libFoods().some((f) => f.useCount > 0)) {
    html += `<div class="card soft"><h3>שמחה שאת כאן</h3>
      <p class="note">מתחילים פשוט: רושמים את מה שאוכלים היום. כל מאכל שתרשמי נשמר במאכלים שלך, ובפעם הבאה הוא מחכה שם ללחיצה.</p>
      <a class="btn block" href="#/add" style="margin-top:10px">${icon('plus')}לרשום את הארוחה הראשונה</a>
      <a class="btn block ghost" href="#/guide" style="margin-top:8px">${icon('list')}מדריך קצר לאפליקציה</a></div>`;
  }

  /* --- hero --- */
  const pct = tot.k / target;
  const color = pct > 1 ? 'var(--over)' : pct > 0.9 ? 'var(--dens-y)' : 'var(--good)';
  let mid;
  if (remaining < 0) mid = `<span class="dnum" style="color:var(--accent)">+${fmt(-remaining)}</span><span class="lbl">מעל היעד</span>`;
  else if (evening) mid = `<span class="dnum">${fmt(remaining)}</span><span class="lbl">נשאר לערב</span>`;
  else mid = `<span class="dnum">${fmt(remaining)}</span><span class="lbl">נשארו</span>`;
  const weekAvg = C.weekAverage(ctx.totals, ctx.closedSet, date, ctx.t);
  const streakDays = C.streak(C.loggedSet(ctx.totals, ctx.closedSet), ctx.t);
  html += `<div class="card hero">
    <div class="ringwrap">
      <div class="ring">${ringSvg(pct, color)}<div class="mid">${mid}</div></div>
      <div class="heroside">
        <div class="line"><span class="muted">אכלת</span> <b class="dnum big">${fmt(tot.k)}</b> <span class="muted">מתוך</span> <b class="n">${fmt(target)}</b></div>
        <div class="line small muted">חלבון <b class="n" style="color:var(--text)">${fmt(tot.p)}</b> מתוך <span class="n">${fmt(ctx.pGoal)}</span> גרם</div>
        <div class="bar" style="margin:4px 0 10px"><div style="width:${Math.min(100, tot.p / ctx.pGoal * 100)}%"></div></div>
        <div class="row wrap" style="gap:6px">
          ${weekAvg ? `<span class="pill ${weekAvg.avg <= target ? 'good' : ''}">${icon('calendar')}השבוע <span class="n">${fmt(weekAvg.avg)}</span></span>` : ''}
          ${isToday && streakDays >= 2 ? `<span class="pill gold">${icon('flame')}<span class="n">${streakDays}</span> ימים ברצף</span>` : ''}
        </div>
      </div>
    </div>
    ${remaining < 0 ? `<p class="note" style="margin-top:10px">${isToday ? 'מעל היעד היום. מחר יום חדש, ומה שקובע הוא הממוצע של השבוע.' : 'באותו יום היית מעל היעד.'}</p>` : ''}
    <div id="combos"></div>
  </div>`;

  /* --- weighing --- */
  if (isToday) {
    const todayW = ctx.weights.find((w) => w.date === ctx.t);
    const waists = ctx.measurements.filter((m) => m.waistCm).sort((a, b) => (a.date < b.date ? -1 : 1));
    const lastWaist = waists[waists.length - 1];
    const measureDay = APP.profile.measureDay ?? 0;
    if (new Date().getDay() === measureDay && (!todayW || !lastWaist || C.diffDays(lastWaist.date, ctx.t) >= 6)) {
      html += `<div class="card gold"><h3 class="row">${icon('tape')}היום יום המדידה</h3>
        <p class="note">פעם בשבוע, בבוקר ולפני האוכל. ההיקף מראה ירידה בשומן גם כשהמשקל מתעקש.</p>
        <div class="grid2" style="margin-top:8px">
          <label class="field"><span>משקל (ק״ג)</span><input class="num" id="mw" inputmode="decimal" value="${todayW ? todayW.kg : ''}"></label>
          <label class="field"><span>מותניים (ס״מ)</span><input class="num" id="mwaist" inputmode="decimal" value="${lastWaist && lastWaist.date === ctx.t ? lastWaist.waistCm : ''}"></label>
        </div>
        <button class="btn block" data-act="measure">${icon('check')}לשמור</button></div>`;
    } else if (!todayW && hour < 13) {
      html += `<div class="linkrow" data-act="weigh" style="border:none">${icon('scale')}<span>לרשום משקל בוקר</span><span class="faint">(לא חובה)</span>${icon('chev', 'chev')}</div>`;
    }
  }

  /* --- meals --- */
  const prevBySlot = {};
  for (const s of C.SLOTS) {
    const prev = ctx.recent.filter((e) => e.slot === s && e.date < date && C.diffDays(e.date, date) <= 14);
    if (prev.length) {
      const d = prev.reduce((m, e) => (e.date > m ? e.date : m), '');
      prevBySlot[s] = { date: d, entries: prev.filter((e) => e.date === d) };
    }
  }
  for (const s of C.SLOTS) {
    const list = entries.filter((e) => e.slot === s);
    if (s === 'snack' && !list.length && (!isToday || closed)) continue;
    const st = C.sum(list);
    const prev = prevBySlot[s];
    const canAdd = !closed;
    html += `<div class="card slot ${list.length ? '' : 'empty-slot'}">
      <div class="slothead">
        <span class="name">${C.SLOT_HE[s]}</span>
        ${list.length ? `<span class="kc n">${fmt(st.k)}</span>` : ''}
        ${st.p >= (APP.profile.proteinPerMeal || 25) ? `<span class="pill good">${icon('check')}חלבון</span>` : ''}
        <span class="grow"></span>
        ${canAdd && prev ? `<button class="linkbtn" data-act="copyslot" data-s="${s}">${icon('copy', 'sm')}${C.diffDays(prev.date, date) === 1 ? 'כמו אתמול' : 'כמו ב' + fmtDateShort(prev.date)}</button>` : ''}
        ${canAdd ? `<a class="iconbtn" href="#/add?slot=${s}${isToday ? '' : '&date=' + date}" aria-label="להוסיף ל${C.SLOT_HE[s]}" style="color:var(--accent)">${icon('plus')}</a>` : ''}
      </div>
      ${list.length ? entriesHtml(list) : ''}
      ${list.length >= 2 && !list.every((e) => e.mealId) ? mealHintHtml(s, list, date, ctx) : ''}
    </div>`;
  }

  /* --- movement: a walk and the day's steps, shown only (28.11) --- */
  html += activityCardHtml(dayRec, date, isToday, ctx);

  /* --- end of day --- */
  if (isToday && entries.length && !closed) {
    html += `<button class="btn block ghost" data-act="close" style="margin-top:4px">${icon('moon')}סיימתי את היום</button>`;
  } else if (closed) {
    html += `<div class="card good"><h3 class="row">${icon('check')}${dayRec.coachTitle ? esc(dayRec.coachTitle) : isToday ? 'היום סגור' : 'היום נסגר'}</h3>
      ${dayRec.coachNote ? `<p class="note" style="color:var(--text)">${esc(dayRec.coachNote)}</p>` : ''}
      ${isToday ? `<button class="linkbtn" data-act="reopen">לפתוח מחדש</button>` : ''}</div>`;
  }
  if (!isToday && entries.length) {
    html += `<button class="btn block ghost" data-act="copyday" style="margin-top:4px">${icon('copy')}להעתיק את כל היום להיום</button>`;
  }
  setView(html);
  const stepsIn = $('#steps');
  if (stepsIn) {
    // Enter on the keyboard saves directly (a click() would be swallowed while a tour lights only the field)
    stepsIn.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); stepsIn.blur(); saveStepsNow(date, ctx); } };
    // what she types saves quietly as she goes, so leaving the app (home button,
    // keyboard still open) never loses a number she typed
    let quiet = null;
    const quietSave = () => { clearTimeout(quiet); quiet = null; const s = parseSteps(stepsIn.value); if (s.ok) saveActivity(date, { steps: s.steps }); };
    stepsIn.oninput = () => { clearTimeout(quiet); quiet = setTimeout(quietSave, 700); };
    stepsIn.onchange = quietSave;
  }
  growMeters(date, pct, tot.p / ctx.pGoal);
  if (isToday && !closed && dinnerLogged) prefetchCoach(ctx, date, entries);

  /* --- evening suggestions --- */
  let combos = [];
  if (evening && !dinnerLogged) {
    const dinnerFoods = libFoods().filter((f) => (f.slotCounts?.dinner || 0) > 0)
      .sort((a, b) => b.slotCounts.dinner - a.slotCounts.dinner)
      .map((f) => { const g = portionGrams(f); const n = C.nutrition(f.per100, g); return { id: f.id, name: compactName(f.name), k: n.k, p: n.p, grams: g, food: f }; });
    combos = C.eveningCombos(dinnerFoods, remaining);
    if (combos.length) {
      $('#combos').innerHTML = `<div class="divider"></div><div class="bold small" style="margin-bottom:6px">מה נכנס הערב</div>
        <div class="chips wrap">${combos.map((c, i) => `<button class="chip" data-act="combo" data-i="${i}">${c.items.map((x) => esc(x.name)).join(' + ')} <span class="sub n">${fmt(c.k)}</span></button>`).join('')}</div>`;
    }
  }

  VIEW.onclick = async (ev) => {
    const b = ev.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'entry') {
      const e = entries.find((x) => x.id === b.dataset.id);
      if (e) openEntrySheet(e);
    } else if (act === 'copyslot') {
      const prev = prevBySlot[b.dataset.s];
      const copies = await copyEntries(prev.entries, { date, slot: b.dataset.s });
      vibrate();
      toast(`הועתקו ${copies.length} מאכלים`, { label: 'ביטול', fn: () => undoEntries(copies) });
      rerender();
    } else if (act === 'combo') {
      const c = combos[+b.dataset.i];
      openConfirmList(c.items.map((x) => ({ food: S.viewLib(x.food), grams: x.grams, portion: x.food.lastPortion })), { title: 'ארוחת ערב', slot: 'dinner' });
    } else if (act === 'measure') {
      const kg = num($('#mw').value), waist = num($('#mwaist').value);
      if (kg != null && (kg < 30 || kg > 300)) { toast('המשקל נראה לא נכון'); return; }
      if (kg != null) await DB.put('weights', { date: ctx.t, kg: C.r1(kg) });
      if (waist != null) await DB.put('measurements', { date: ctx.t, waistCm: C.r1(waist) });
      afterDataChange(ctx.t); vibrate(); toast(savedToast(ctx, { kg, waist }) || 'נשמר. אפשר לראות את המגמה במסך ההתקדמות');
      rerender();
    } else if (act === 'weigh') {
      openWeighSheet(ctx);
    } else if (act === 'savemeal') {
      const list = entries.filter((e) => e.slot === b.dataset.s && e.foodId);
      openSaveMealSheet(list, b.dataset.s);
    } else if (act === 'hintoff') {
      await saveUi({ mealHintOff: [...(APP.ui.mealHintOff || []).slice(-30), date + ':' + b.dataset.s] });
      rerender();
    } else if (act === 'close') {
      openCloseDay(ctx, date, entries);
    } else if (act === 'reopen') {
      await DB.put('days', { ...dayRec, closed: false });
      rerender();
    } else if (act === 'walk') {
      const walked = !(dayRec && dayRec.walked);
      // steps typed but not saved yet stay: the redraw would wipe the field
      const typed = parseSteps($('#steps').value);
      await saveActivity(date, typed.ok && typed.steps !== (dayRec && dayRec.steps || null) ? { walked, steps: typed.steps } : { walked });
      vibrate();
      if (walked) toast(isToday ? 'כל הכבוד על ההליכה' : 'נרשמה הליכה');
      rerender();
    } else if (act === 'steps') {
      await saveStepsNow(date, ctx);
    } else if (act === 'copyday') {
      const copies = await copyEntries(entries, { date: ctx.t });
      toast(`הועתקו ${copies.length} מאכלים להיום`, { label: 'ביטול', fn: () => undoEntries(copies) });
      location.hash = '#/';
    }
  };
}

/* Movement lives on the day's record in 'days' (walked, steps), next to the
   day's closing, so no new store and nothing changes in the backup format.
   The calories are shown only: the eating target never moves (Daniel, 28.11). */
function activityKcal(steps, date, ctx) {
  const p = APP.profile;
  return C.stepsKcal(steps, C.kgNow(p, ctx.weights, date), p.heightCm, p.sex);
}
async function saveActivity(date, patch) {
  const cur = (await DB.get('days', date)) || { date };
  await DB.put('days', { ...cur, ...patch, date });
  afterDataChange(date);
}
const parseSteps = (v) => C.parseSteps(v);
let savingSteps = false;
async function saveStepsNow(date, ctx) {
  if (savingSteps) return;
  const s = parseSteps($('#steps') ? $('#steps').value : '');
  if (!s.ok) { toast('מספר הצעדים נראה לא נכון. כותבים רק ספרות, למשל 6000'); return; }
  savingSteps = true;
  try {
    await saveActivity(date, { steps: s.steps });
    vibrate();
    const kcal = s.steps ? activityKcal(s.steps, date, ctx) : 0;
    toast(kcal ? `נשמר. שרפת בערך ${fmt(kcal)} קלוריות בתנועה` : 'נשמר');
    rerender();
  } finally { savingSteps = false; }
}
function activityCardHtml(dayRec, date, isToday, ctx) {
  const walked = !!(dayRec && dayRec.walked);
  const steps = dayRec && dayRec.steps ? dayRec.steps : null;
  const kcal = steps ? activityKcal(steps, date, ctx) : 0;
  return `<div class="card act" id="actcard">
    <h3 class="row">${icon('walk')}תנועה ${isToday ? 'היום' : 'באותו יום'}</h3>
    <button class="chip ${walked ? 'on' : ''}" data-act="walk" aria-pressed="${walked}">${walked ? icon('check', 'sm') : icon('walk', 'sm')}${walked ? 'יצאת להליכה' : 'יצאתי להליכה'}</button>
    <label class="field" style="margin:12px 0 0"><span>כמה צעדים ${isToday ? 'היום' : 'באותו יום'}</span>
      <div class="row" style="gap:8px">
        <input class="num grow" id="steps" inputmode="numeric" enterkeyhint="done" placeholder="מתוך ${esc(CFG.STEPS_APP || 'אפליקציית הצעדים')}" value="${steps || ''}">
        <button class="btn" data-act="steps" style="flex:none">${icon('check')}לשמור</button>
      </div></label>
    ${kcal ? `<p class="note" style="color:var(--text); margin:10px 0 0"><span class="n">${fmt(steps)}</span> צעדים: שרפת בערך <b class="n">${fmt(kcal)}</b> קלוריות בתנועה. היעד של האוכל נשאר כמו שהוא, וההליכה עוזרת לרדת מהר יותר.</p>` : ''}
  </div>`;
}

function entriesHtml(list) {
  let html = '', lastMeal = null;
  for (const e of list) {
    if (e.mealId && e.mealId !== lastMeal) {
      html += `<div class="mealtag">${icon('book', 'sm')}${esc(e.mealName || 'ארוחה קבועה')}</div>`;
    }
    lastMeal = e.mealId || null;
    const k100 = e.per100 ? e.per100.k : (e.grams ? e.k * 100 / e.grams : null);
    html += `<div class="entry ${e.mealId ? 'sub' : ''}" data-act="entry" data-id="${e.id}">
      ${e.quick ? `<span style="color:var(--faint)">${icon('bolt', 'sm')}</span>` : dot(k100, e.liquid)}
      <div class="nm"><div class="t">${esc(e.name)}</div><div class="s">${amountLabel(e)}</div></div>
      <span class="k n">${fmt(e.k)}</span></div>`;
  }
  return html;
}

function openWeighSheet(ctx) {
  const last = [...ctx.weights].sort((a, b) => (a.date < b.date ? -1 : 1)).pop();
  const body = openModal(`<h3>משקל הבוקר</h3>
    <p class="note">כדאי אחרי השירותים ולפני האוכל. המספר של יום אחד קופץ, הממוצע השבועי הוא מה שחשוב.</p>
    <label class="field"><span>ק״ג</span><input class="num" id="wkg" inputmode="decimal" placeholder="${last ? last.kg : ''}"></label>
    <button class="btn block" data-act="save">${icon('check')}לשמור</button>`);
  setTimeout(() => $('#wkg') && $('#wkg').focus(), 250);
  body.onclick = async (ev) => {
    if (!ev.target.closest('[data-act="save"]')) return;
    const kg = num($('#wkg').value);
    if (kg == null || kg < 30 || kg > 300) { toast('המשקל נראה לא נכון'); return; }
    await DB.put('weights', { date: ctx.t, kg: C.r1(kg) });
    afterDataChange(ctx.t);
    closeModal(); vibrate();
    toast(savedToast(ctx, { kg }) || 'נשמר');
    rerender();
  };
}

/* What she reads right after saving a weight or a waist: a high weigh-in is
   water, a flat week gets its perspective (Calc.progressNote), else null. */
function savedToast(ctx, { kg, waist }) {
  const t = ctx.t;
  const weights = kg != null ? [...ctx.weights.filter((w) => w.date !== t), { date: t, kg: C.r1(kg) }] : ctx.weights;
  const measurements = waist != null ? [...ctx.measurements.filter((m) => m.date !== t), { date: t, waistCm: C.r1(waist) }] : ctx.measurements;
  const p = C.progressNote({ weights, measurements, profile: APP.profile, today: t });
  // the waist she just typed comes first: the weight field may still hold this morning's number
  if (p && waist != null && p.measureToast) return p.measureToast;
  if (kg != null && (C.scaleNote({ weights, measurements, today: t }) || '').startsWith('השקילה')) return 'נשמר. השקילה קצת גבוהה, זה מים. הממוצע קובע';
  if (p && kg != null && p.weighToast) return p.weighToast;
  return null;
}

/* "You ate almost this same meal on another day — keep it?" Shown when today's
   foods in this meal overlap ≥60% (and 2+ foods) with a meal from the last
   14 days, and no saved meal already covers it. */
function mealHintHtml(slot, list, date, ctx) {
  const ids = new Set(list.map((e) => e.foodId).filter(Boolean));
  const jaccard = (a, b) => { let inter = 0; a.forEach((x) => { if (b.has(x)) inter++; }); return { j: inter / (a.size + b.size - inter || 1), inter }; };
  const covered = APP.meals.some((m) => jaccard(ids, new Set(m.items.map((x) => x.foodId))).j >= 0.6);
  const off = (APP.ui.mealHintOff || []).includes(date + ':' + slot);
  const byDay = new Map();
  for (const e of ctx.recent) {
    if (e.slot !== slot || e.date >= date || !e.foodId || C.diffDays(e.date, date) > 14) continue;
    if (!byDay.has(e.date)) byDay.set(e.date, new Set());
    byDay.get(e.date).add(e.foodId);
  }
  const twin = [...byDay.entries()].find(([, set]) => { const r = jaccard(ids, set); return r.j >= 0.6 && r.inter >= 2; });
  if (twin && !covered && !off) {
    return `<div class="hint">${icon('sparkle')}<div class="grow"><b>זו כבר ארוחה קבועה?</b><br>
      <span class="small">אכלת כמעט אותו דבר גם ${C.diffDays(twin[0], date) === 1 ? 'אתמול' : 'ב' + fmtDateLong(twin[0])}. אם תשמרי, בפעם הבאה היא תחכה במסך ההוספה.</span>
      <div class="row" style="margin-top:8px"><button class="btn small" data-act="savemeal" data-s="${slot}">לשמור</button>
      <button class="btn small ghost" data-act="hintoff" data-s="${slot}">לא עכשיו</button></div></div></div>`;
  }
  return covered ? '' : `<button class="linkbtn small" data-act="savemeal" data-s="${slot}">${icon('book', 'sm')}לשמור כארוחה קבועה</button>`;
}

function openSaveMealSheet(entries, slot) {
  const body = openModal(`<h3>לשמור כארוחה קבועה</h3>
    <p class="note">בפעם הבאה היא תחכה במסך ההוספה. לוחצים עליה, מורידים סימון ממה שלא אכלת הפעם, וזהו.</p>
    <label class="field"><span>שם הארוחה</span><input id="mname" value="${esc(C.SLOT_HE[slot] + ' רגיל')}"></label>
    <button class="btn block" data-act="save">${icon('check')}לשמור</button>`);
  body.onclick = async (ev) => {
    if (!ev.target.closest('[data-act="save"]')) return;
    const name = $('#mname').value.trim();
    if (!name) { toast('צריך שם'); return; }
    const slotCounts = { breakfast: 0, lunch: 0, dinner: 0, snack: 0 };
    slotCounts[slot] = 1;
    const meal = { id: uid('m'), name, slot, slotCounts,
      items: entries.map((e) => ({ foodId: e.foodId, name: e.name, grams: e.grams, portion: e.portion })), useCount: 0, lastUsed: Date.now() };
    await DB.put('meals', meal);
    APP.meals.push(meal);
    closeModal(); toast('נשמר בארוחות הקבועות'); rerender();
  };
}

/* Everything the day-close note is built from, and the request Gemini gets.
   Shared by closing the day and by the background prefetch, so both ask for
   exactly the same note. key changes whenever anything she logged changes. */
function coachRequest(ctx, date, entries) {
  const tot = C.sum(entries);
  const closedPlus = new Set([...ctx.closedSet, date]);
  const weekAvg = C.weekAverage(ctx.totals, closedPlus, date, ctx.t);
  const streakDays = C.streak(C.loggedSet(ctx.totals, [...closedPlus]), ctx.t);
  const avg7 = C.avgWindow(ctx.weights, ctx.t, 7) ?? ctx.kg;
  const avoid = APP.profile.avoid || C.avoidDefault();
  const facts = C.coachFacts(entries, ctx.totals, date, ctx.recent.filter((e) => e.date >= C.addDays(date, -30)), avoid);
  const before = ctx.days.filter((d) => d.coachNote && d.date < date).sort((a, b) => (a.date < b.date ? 1 : -1));
  const recent = before.slice(0, 7).map((d) => d.coachNote);
  const recentTitles = before.slice(0, 7).map((d) => d.coachTitle).filter(Boolean);
  const angle = C.pickAngle({ date, ...facts, streakDays, weekAvg: weekAvg && weekAvg.avg, lastAngle: before[0] && before[0].coachAngle });
  const prevAvg = C.avgWindow(ctx.weights, C.addDays(ctx.t, -7), 7);
  const payload = { kind: 'day', kcal: tot.k, target: ctx.target, protein: tot.p, proteinGoal: ctx.pGoal,
    weekAvg: weekAvg && weekAvg.avg, streak: streakDays, toMilestone: C.toMilestone(streakDays),
    weightTrend: prevAvg != null && avg7 != null ? C.r1(avg7 - prevAvg) : null,
    slots: C.dayTotals(entries).get(date)?.slots,
    meals: facts.meals, yesterday: facts.yesterday, dinnerAvg14: facts.dinnerAvg14,
    // "the lightest dinner in days" is praise for eating less: never sent from the sister's app
    breakfastDays14: facts.breakfastDays14, dinnerLightestIn: C.isTeen() ? null : facts.dinnerLightestIn, newFoods: facts.newFoods,
    weekday: facts.weekday, angle, recent, recentTitles,
  };
  // what the note may say about today against other days changes too if she edits an earlier day
  const key = date + '|' + angle + '|' + recent.length + '|'
    + JSON.stringify([facts.yesterday, facts.dinnerAvg14, facts.dinnerLightestIn, facts.newFoods]) + '|'
    + entries.map((e) => `${e.slot}:${e.name}:${Math.round(e.k || 0)}`).sort().join(',');
  return { tot, weekAvg, streakDays, avg7, facts, before, recent, angle, payload, key };
}

/* Gemini can take up to 20 s, and she was leaving before the note arrived
   (14.10). Once dinner is logged the note is asked for in the background and
   kept, so closing the day shows it at once. It is used only for the exact
   meals it was written for, and at most 4 asks a day come out of the 20 free. */
let prefetchTimer = null, prefetchRun = null;
const aiOnNow = () => !!(window.AI && AI.enabled() && APP.ui.aiEnabled !== false);
// still looking at today, with no sheet open: she has stopped adding for now
function restingOnToday() {
  const h = location.hash.replace(/^#\/?/, '');
  return (h === '' || h === 'day/' + today()) && !modalOpen();
}
function prefetchCoach(ctx, date, entries) {
  clearTimeout(prefetchTimer);
  if (!aiOnNow() || !online()) return;
  // 8 s of quiet on the day screen first: she often logs dinner as several items,
  // and each one goes through the add screen (where this timer must not fire)
  prefetchTimer = setTimeout(async () => {
    try {
      if (!restingOnToday() || date !== today()) return;
      const req = coachRequest(ctx, date, entries);
      if ((APP.ui.coachPrefetch && APP.ui.coachPrefetch.key === req.key) || (prefetchRun && prefetchRun.key === req.key)) return;
      const count = APP.ui.coachPrefetchCount && APP.ui.coachPrefetchCount.date === date ? APP.ui.coachPrefetchCount.n : 0;
      if (count >= 4) return;
      await saveUi({ coachPrefetchCount: { date, n: count + 1 } });
      // a request that hangs must not hold the slot forever
      const run = { key: req.key, promise: Promise.race([AI.coach(req.payload),
        new Promise((_, no) => setTimeout(() => no(Object.assign(new Error('timeout'), { why: 'timeout' })), 25000))]) };
      prefetchRun = run;
      try {
        const r = await run.promise;
        await saveUi({ coachPrefetch: { date, key: req.key, text: r.text, title: r.title || '' } });
      } catch (_) { /* closing the day asks again, or shows the app's own note */ }
      if (prefetchRun === run) prefetchRun = null;
      refreshBank().catch(() => {});
    } catch (_) { /* a background nicety: never an error she sees */ }
  }, 8000);
}

function openCloseDay(ctx, date, entries) {
  clearTimeout(prefetchTimer);
  const req = coachRequest(ctx, date, entries);
  const { tot, weekAvg, streakDays, avg7, facts, before, recent, angle } = req;
  const tdee = C.currentTdee(APP.profile, ctx.kg, ctx.t);
  // the evening's fallback words: Gemini's weekly bank when there is one, else the built-in lines
  const bankSrc = APP.ui.cheerBank && APP.ui.cheerBank.titles ? APP.ui.cheerBank : C.STARTER_BANK;
  const used = APP.ui.cheerUsed || [];
  // a bank saved before 14.10 may still hold a food idea; it closes the note, so it is held to the same rule
  const bankLine = C.pickFresh(bankSrc.lines.filter((s) => !C.avoidsFood(s, C.SUGGEST_WORDS)), used, date + 'l');
  let title = C.pickFresh(bankSrc.titles, used, date + 't');
  let note = C.coachLocal({ protein: tot.p, proteinGoal: ctx.pGoal, streakDays, ...facts, date, recent, bankLine });
  // the celebration's extra line: the way she has come, never the same kind two evenings running
  const journey = C.journeyLine({ weights: ctx.weights, measurements: ctx.measurements, profile: APP.profile,
    totalsMap: ctx.totals, today: date, lastKind: before[0] && before[0].journeyKind });
  let src = 'local', why = null;
  // a note already written in the background for exactly these meals: shown at once
  // (only while the smart help is on, and checked again against today's avoid list)
  const pre = APP.ui.coachPrefetch;
  const ready = aiOnNow() && pre && pre.key === req.key && !C.suggestsAvoided(pre.text, APP.profile.avoid || C.avoidDefault())
    && !C.suggestsAvoided(pre.text, C.SUGGEST_WORDS) ? pre : null;
  if (ready) { note = ready.text; if (ready.title) title = ready.title; src = 'ai'; }
  // Otherwise Gemini writes the note when it can. Until it answers (or gives up) the card
  // shows a quiet placeholder, so the text never changes in front of her.
  const aiOn = !!(window.AI && AI.enabled() && APP.ui.aiEnabled !== false);
  const askAi = !ready && aiOn && online();
  if (!askAi && !ready) why = !(window.AI && AI.configured()) ? 'none' : APP.ui.aiEnabled === false ? 'off' : !online() ? 'offline' : 'notready';
  // only for a fully logged day: a half-logged 900 kcal day would promise a fantasy
  const forecast = entries.length >= 3 && tot.k >= ctx.target * 0.8 && tot.k < tdee ? C.forecast(avg7, tdee, tot.k) : null;
  const showForecast = forecast != null && forecast < avg7;
  const body = openModal(`<h3>סיכום היום</h3>
    <div class="card flat" style="margin-bottom:10px">
      <div class="kv"><span>קלוריות</span><b><span class="n">${fmt(tot.k)}</span> מתוך <span class="n">${fmt(ctx.target)}</span></b></div>
      <div class="kv"><span>חלבון</span><b><span class="n">${fmt(tot.p)}</span> גרם</b></div>
      ${weekAvg ? `<div class="kv"><span>ממוצע השבוע</span><b class="n">${fmt(weekAvg.avg)}</b></div>` : ''}
      ${streakDays >= 2 ? `<div class="kv"><span>ימים ברצף</span><b class="n">${streakDays}</b></div>` : ''}
    </div>
    <div class="card good daynote">
      ${showForecast ? `<p class="forecast">אם כל יום ייראה כמו היום, בעוד 5 שבועות המשקל יהיה בערך <b class="n">${fmt1(forecast)}</b> ק״ג.</p>` : ''}
      <p id="coach" class="coach${askAi ? ' wait' : ''}">${askAi ? '<span class="skl"></span><span class="skl short"></span>' : esc(note)}</p>
    </div>
    <button class="btn block goodbtn" data-act="close">${icon('check')}לסגור את היום</button>`);
  let settle;
  const settled = new Promise((r) => { settle = r; });
  if (askAi) {
    const show = (res, err) => {
      const el = $('#coach');
      if (settle === null) return;
      if (res) { note = res.text; if (res.title) title = res.title; src = 'ai'; why = null; }
      else why = (err && err.why) || 'timeout';
      settle(); settle = null;
      if (!el) return;
      el.classList.remove('wait');
      el.textContent = note;
    };
    // the background ask for these same meals may still be on its way: wait for it, don't ask twice
    const pending = prefetchRun && prefetchRun.key === req.key ? prefetchRun.promise : AI.coach(req.payload);
    pending.then((r) => show(r), (e) => show(null, e)).then(() => refreshBank()).catch(() => {});
    // she leaves the app if it keeps her waiting (14.10): after 7 s, the app's own note
    setTimeout(() => show(null, { why: 'timeout' }), 7000);
  } else { settle(); settle = null; }
  body.onclick = async (ev) => {
    const btn = ev.target.closest('[data-act="close"]');
    if (!btn || btn.disabled) return;
    // tapped before the note arrived: wait for it rather than save words she never saw
    btn.disabled = true;
    if (settle) { btn.innerHTML = 'רגע…'; await settled; }
    // keep what else the day holds (her walk and steps, 28.11)
    const cur = (await DB.get('days', date)) || {};
    await DB.put('days', { ...cur, date, closed: true, closedAt: Date.now(), coachNote: note, coachTitle: title,
      coachSrc: src, coachWhy: why, coachAngle: angle, coachPre: !!ready, journeyKind: journey ? journey.kind : null });
    await saveUi({ cheerUsed: [...used, title, bankLine].filter(Boolean).slice(-80) });
    afterDataChange(date);
    if (window.Cloud && Cloud.enabled()) Cloud.backup(true).catch(() => {});
    closeModal(); vibrate([20, 40, 20]);
    celebrate({ title: C.MILESTONE_TITLE[streakDays] || title, badge: C.MILESTONE_TITLE[streakDays] ? '' : (streakDays >= 3 ? `${streakDays} ימים ברצף` : ''), note, extra: journey && journey.text });
    rerender();
  };
}

/* Gemini's weekly bank of warm lines for the evenings it can't answer. Asked
   right after the day's note settles (never alongside it), at most once a week. */
async function refreshBank() {
  const bank = APP.ui.cheerBank;
  if (!(window.AI && AI.enabled() && APP.ui.aiEnabled !== false && online())) return;
  if (bank && bank.at && Date.now() - bank.at < 7 * 864e5) return;
  if (APP.ui.cheerBankTry && Date.now() - APP.ui.cheerBankTry < 864e5) return;   // one failed try a day at most
  await saveUi({ cheerBankTry: Date.now() });
  try {
    const r = await AI.bank();
    await saveUi({ cheerBank: { at: Date.now(), ...r } });
  } catch (_) { /* the built-in lines keep working */ }
}

/* ================= add ================= */
/* The add screen is HER kitchen: her fixed meals and her foods as big tiles,
   sorted by what she usually eats at this meal. The 4,624-item ministry DB
   only appears when she asks for it (or when her own foods have no match). */
async function viewAdd(parts, params) {
  const date = params.date && params.date <= today() ? params.date : today();
  let slot = params.slot || nowSlot();
  const aiOn = !!(window.AI && AI.enabled() && APP.ui.aiEnabled !== false);
  const camOn = !!(window.AI && AI.configured());
  setTitle(date === today() ? 'הוספה' : 'הוספה ל' + relDay(date));
  const dayEntries = await DB.byIndex('entries', 'date', date);
  const slotSum = () => C.sum(dayEntries.filter((e) => e.slot === slot)).k;
  let showAllFoods = false;
  let mohFor = null;           // query the ministry DB was opened for

  setView(`
    <div class="seg" id="aslot">${C.SLOTS.map((s) => `<button class="${s === slot ? 'on' : ''}" data-act="slot" data-s="${s}">${C.SLOT_HE[s]}</button>`).join('')}</div>
    <div class="faint center" id="asum" style="margin:6px 0 10px"></div>
    <div class="searchbox">${icon('search')}<input type="search" id="q" placeholder="לחפש במאכלים שלי" autocomplete="off"></div>
    <div id="home"></div>
    <div id="res" hidden></div>
  `);

  const updSum = () => {
    const k = slotSum();
    $('#asum').textContent = k ? `ב${C.SLOT_HE[slot]} ${date === today() ? 'היום' : ''} כבר נרשמו ${fmt(k)} קלוריות` : `מוסיפים ל${C.SLOT_HE[slot]}`;
  };

  const drawHome = () => {
    const meals = mealsForSlot(slot);
    const foods = foodsForSlot(slot);
    const LIMIT = 12;
    const shown = showAllFoods ? foods : foods.slice(0, LIMIT);
    /* The camera sits above her own tiles, the way the photo trackers put it:
       her meals stay one tap away right underneath, and the Today screen is
       untouched. */
    let html = camOn
      ? `<button class="btn ghost block platebtn" id="platebtn" data-act="plate">${icon('camera')}לצלם את הצלחת</button>
         <div class="center platealt"><button class="linkbtn small" data-act="plategallery">או לבחור תמונה מהגלריה</button></div>`
      : '';
    if (meals.length) {
      html += `<h2 class="section">${icon('book')}הארוחות שלי</h2>
        ${meals.map((m) => `<div class="mealtile" data-act="meal" data-id="${m.id}">
          <div class="grow"><div class="t">${esc(m.name)}</div>
          <div class="s">${m.items.map((x) => esc(compactName((APP.libById.get(x.foodId) || x).name))).join(' · ')}</div></div>
          <div class="k"><b class="dnum big">${fmt(mealKcal(m))}</b><span class="faint">קלוריות</span></div></div>`).join('')}`;
    }
    if (foods.length) {
      html += `<h2 class="section">${icon('leaf')}המאכלים שלי</h2>
        <div class="tiles">${shown.map((f) => {
          const g = portionGrams(f);
          const sub = f.lastPortion ? esc(countLabel(f.lastPortion.name, f.lastPortion.count || 1)) : `${fmt(g)} ${f.liquid ? 'מ״ל' : 'גרם'}`;
          return `<button class="tile" data-act="food" data-id="${f.id}">
            <span class="t">${dot(f.per100.k, f.liquid)}<span class="tt">${esc(compactName(f.name))}</span></span>
            <span class="s">${sub} · <span class="n">${fmt(C.nutrition(f.per100, g).k)}</span></span></button>`;
        }).join('')}</div>
        ${foods.length > LIMIT ? `<div class="center"><button class="linkbtn" data-act="morefoods">${showAllFoods ? 'פחות' : `עוד ${foods.length - LIMIT} מאכלים שלי`}</button></div>` : ''}`;
    } else {
      html += `<div class="card soft" style="margin-top:12px"><h3>עוד אין מאכלים שלך</h3>
        <p class="note">מחפשים מאכל פעם אחת, והוא נשמר כאן. אחרי כמה ימים כמעט כל מה שאת אוכלת יחכה כאן ללחיצה.</p>
        <button class="btn block" data-act="openmoh" style="margin-top:8px">${icon('search')}לחפש מאכל</button></div>`;
    }
    html += `<h2 class="section">${icon('plus')}עוד דרכים להוסיף</h2>
      <div class="chips wrap">
        <button class="chip" data-act="freetext">${icon('mic')}לכתוב או להגיד</button>
        <button class="chip" data-act="barcode">${icon('barcode')}לסרוק ברקוד</button>
        ${aiOn ? `<button class="chip" data-act="label">${icon('label')}לצלם תווית</button>` : ''}
        <button class="chip" data-act="openmoh">${icon('search')}מאכל שלא ברשימה</button>
        <button class="chip" data-act="quickk">${icon('bolt')}רק קלוריות</button>
        <button class="chip" data-act="manual">${icon('pen')}מאכל חדש</button>
      </div>
      <label class="row small muted" style="min-height:44px;margin:4px">
        <input type="checkbox" id="plan" ${APP.planMode ? 'checked' : ''} style="width:22px;height:22px">
        לתכנן לפני שאוכלים (מוסיפים לסל ורואים כמה יישאר)</label>`;
    $('#home').innerHTML = html;
    if (camOn && window.Tour) {
      Tour.tip('plate', '#platebtn',
        'לוחצים כאן ומצלמים את הצלחת מלמעלה. אם יש בתמונה מזלג או יד, אני מעריכה את הכמויות הרבה יותר טוב.');
    }
  };

  const drawResults = async () => {
    const q = $('#q').value.trim();
    $('#home').hidden = !!q || mohFor === '';
    $('#res').hidden = !q && mohFor !== '';
    if (!q && mohFor !== '') { APP.results = []; return; }
    const lib = libViews();
    const mine = q ? S.search(lib, q, { limit: 12, nameOf: (x) => x.name, englishOf: () => '' }) : [];
    const mealHits = q ? APP.meals.filter((m) => S.norm(m.name).includes(S.norm(q))) : [];
    const wantMoh = mohFor !== null && (mohFor === '' || mohFor === q) || (q && !mine.length && !mealHits.length);
    let moh = [];
    if (wantMoh && q) {
      try {
        const all = await loadMoh();
        const have = new Set(mine.map((v) => v.mohCode).filter(Boolean));
        moh = S.search(all, q, { limit: 25 + have.size }).filter((m) => !have.has(m.i)).slice(0, 25).map(S.viewMoh);
      } catch (_) { moh = null; }
    }
    APP.results = [...mine, ...(moh || [])];
    let html = '';
    if (mealHits.length) {
      html += mealHits.map((m) => `<div class="mealtile" data-act="meal" data-id="${m.id}"><div class="grow"><div class="t">${esc(m.name)}</div>
        <div class="s">${m.items.length} מאכלים</div></div><div class="k"><b class="dnum big">${fmt(mealKcal(m))}</b></div></div>`).join('');
    }
    if (mine.length) html += `<div class="faint bold" style="margin:10px 4px 6px">המאכלים שלי</div>` + mine.map((v, i) => resultRow(v, i)).join('');
    if (q && !wantMoh) {
      html += `<button class="btn block ghost" data-act="mohq" style="margin-top:10px">${icon('search')}לחפש "${esc(q)}" במאגר הכללי</button>`;
    } else if (q) {
      html += `<div class="faint bold" style="margin:14px 4px 6px">מהמאגר של משרד הבריאות</div>`;
      if (moh === null) html += '<div class="note center">המאגר לא נטען. בדקי חיבור לאינטרנט.</div>';
      else if (!moh.length) html += `<div class="empty small">לא נמצא "${esc(q)}". אפשר להוסיף כמאכל חדש.</div>`;
      else html += moh.map((v, j) => resultRow(v, mine.length + j)).join('');
    } else {
      html += `<div class="empty small">${icon('search', 'lg')}<br>כתבי שם של מאכל לחיפוש במאגר הכללי</div>
        <div class="center"><button class="linkbtn" data-act="backhome">חזרה למאכלים שלי</button></div>`;
    }
    $('#res').innerHTML = html;
  };
  const resultRow = (v, i) => {
    const g = v.src === 'lib' ? portionGrams(v.ref) : 100;
    const sub = v.src === 'lib'
      ? `${v.lastPortion ? esc(v.lastPortion.name) : fmt(g) + ' גרם'} · ${fmt(C.nutrition(v.per100, g).k)} קלוריות`
      : `ל-100 ${v.liquid ? 'מ״ל' : 'גרם'}: ${fmt(v.per100.k)} קלוריות`;
    return `<div class="item ${v.src === 'lib' ? '' : 'flat'}" data-act="res" data-i="${i}">${dot(v.per100.k, v.liquid)}
      <div class="nm"><div class="t">${esc(v.name)}</div><div class="s">${sub}</div></div></div>`;
  };

  updSum();
  drawHome();
  const afterLog = (es) => { dayEntries.push(...es); updSum(); drawHome(); };

  let t = null;
  VIEW.oninput = (ev) => {
    if (ev.target.id !== 'q') return;
    if (mohFor !== '' && mohFor !== ev.target.value.trim()) mohFor = null;
    clearTimeout(t); t = setTimeout(drawResults, 140);
  };
  VIEW.onchange = (ev) => { if (ev.target.id === 'plan') { APP.planMode = ev.target.checked; saveBasket(); } };
  VIEW.onclick = async (ev) => {
    const b = ev.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    const sheetOpts = { slot, date, onDone: afterLog };
    if (act === 'slot') {
      slot = b.dataset.s;
      document.querySelectorAll('#aslot button').forEach((x) => x.classList.toggle('on', x.dataset.s === slot));
      updSum(); drawHome();
    } else if (act === 'food') {
      openFoodSheet(S.viewLib(APP.libById.get(b.dataset.id)), sheetOpts);
    } else if (act === 'meal') {
      logMealFlow(APP.meals.find((m) => m.id === b.dataset.id), { slot, date, onSaved: afterLog });
    } else if (act === 'morefoods') {
      showAllFoods = !showAllFoods; drawHome();
    } else if (act === 'res') {
      openFoodSheet(APP.results[+b.dataset.i], sheetOpts);
    } else if (act === 'backhome') {
      mohFor = null; $('#q').value = ''; $('#q').placeholder = 'לחפש במאכלים שלי'; drawResults();
    } else if (act === 'mohq') {
      mohFor = $('#q').value.trim(); drawResults();
    } else if (act === 'openmoh') {
      mohFor = ''; $('#q').placeholder = 'לחפש במאגר הכללי'; $('#q').focus(); drawResults();
    } else if (act === 'freetext') {
      openFreeText({ slot, date, aiOn, onSaved: afterLog });
    } else if (act === 'barcode') {
      openBarcode(sheetOpts);
    } else if (act === 'manual') {
      openManualFood({ onSaved: (f) => openFoodSheet(S.viewLib(f), sheetOpts) });
    } else if (act === 'quickk') {
      openQuickKcal({ slot, date });
    } else if (act === 'plate' || act === 'plategallery') {
      /* The picker opens first, straight from her tap: a network wait before
         it could cost the tap and the camera would not open. */
      const file = await pickImage({ camera: act === 'plate' }); if (!file) return;
      if (APP.ui.aiEnabled === false) {
        if (!confirm('העזרה החכמה כבויה. כדי לזהות את הצלחת התמונה נשלחת ל-Google. להפעיל אותה?')) return;
        await saveUi({ aiEnabled: true });
      }
      openModal(`<h3>מסתכלת על הצלחת…</h3><div class="sk" style="height:90px"></div>`);
      if (!(await AI.ensureReady())) {
        closeModal();
        toast(online() ? 'הזיהוי מהתמונה לא זמין כרגע. אפשר לכתוב במילים' : 'אין אינטרנט כרגע');
        return;
      }
      try {
        const { items, image } = await AI.plate(file, libFoods());
        if (!items.length) { closeModal(); toast('לא הצלחתי לזהות. אפשר לכתוב במילים'); return; }
        openConfirmList(items, {
          title: 'זה מה שראיתי', note: 'הערכה בלבד. כדאי לתקן כמויות אם צריך.', slot, date, onSaved: afterLog,
          /* Same photo, her words on top — no need to shoot the plate again. */
          refine: async (note, previous) => (await AI.plate(null, libFoods(), { image, note, previous })).items,
        });
      } catch (e) { closeModal(); toast(aiErrorText(e)); }
    } else if (act === 'label') {
      const file = await pickImage(); if (!file) return;
      openModal(`<h3>קוראת את התווית…</h3><div class="sk" style="height:90px"></div>`);
      try {
        const v = await AI.label(file);
        openManualFood({ prefill: { ...v, source: 'label' }, note: 'אלה המספרים שקראתי מהתווית. כדאי להשוות ואז לשמור.', onSaved: (f) => openFoodSheet(S.viewLib(f), sheetOpts) });
      } catch (e) { closeModal(); toast(aiErrorText(e)); }
    }
  };
}

/* Her foods, most relevant to this meal first: how often she had it at this
   meal, then overall use, then favourites and recency. */
function foodsForSlot(slot) {
  return libFoods().filter((f) => f.source !== 'recipe' || APP.recipes.some((r) => r.id === f.recipeId))
    .sort((a, b) => ((b.slotCounts?.[slot] || 0) - (a.slotCounts?.[slot] || 0))
      || ((b.useCount || 0) - (a.useCount || 0))
      || ((b.fav ? 1 : 0) - (a.fav ? 1 : 0))
      || ((b.lastUsed || 0) - (a.lastUsed || 0)));
}
function mealsForSlot(slot) {
  return [...APP.meals].sort((a, b) => ((b.slotCounts?.[slot] || 0) - (a.slotCounts?.[slot] || 0))
    || ((b.slot === slot ? 1 : 0) - (a.slot === slot ? 1 : 0))
    || ((b.lastUsed || 0) - (a.lastUsed || 0)));
}

function openFreeText({ slot, date, aiOn, onSaved }) {
  const body = openModal(`<h3>לכתוב או להגיד</h3>
    <textarea id="ft" rows="3" placeholder="2 ביצים, פרוסת חלה, 30 גרם בולגרית"></textarea>
    <div class="row" style="margin-top:10px">
      ${speechSupported() ? `<button class="btn ghost" data-act="mic" style="padding:0 16px">${icon('mic')}להגיד</button>` : ''}
      <button class="btn grow" data-act="go">${icon('check')}להמשיך</button>
    </div>`);
  setTimeout(() => { const f = $('#ft'); if (f) f.focus(); }, 250);
  const go = async () => {
    const text = ($('#ft').value || '').trim();
    if (!text) { toast('כתבי מה אכלת'); return; }
    openModal(`<h3>רגע, מסדרת…</h3><div class="sk" style="height:90px"></div>`);
    let items = null, note = '';
    if (aiOn && online()) {
      try { items = await AI.describe(text, libFoods()); } catch (e) { note = 'העזרה החכמה לא זמינה כרגע, זה פענוח בסיסי.'; }
    }
    if (!items || !items.length) {
      const moh = await loadMoh().catch(() => []);
      items = Parse.parse(text, { lib: libViews(), moh });
    }
    if (!items.length) { closeModal(); toast('לא הבנתי. אפשר לחפש מאכל'); return; }
    openConfirmList(items, { title: 'זה מה שהבנתי', note, slot, date, onSaved });
  };
  body.onclick = (ev) => {
    const b = ev.target.closest('[data-act]'); if (!b) return;
    if (b.dataset.act === 'go') go();
    else if (b.dataset.act === 'mic') dictate((txt) => { $('#ft').value = ($('#ft').value ? $('#ft').value + ', ' : '') + txt; go(); }, b);
  };
}
function aiErrorText(e) {
  if (e && (e.status === 429 || e.status === 503)) return 'העזרה החכמה עמוסה, אפשר לנסות שוב בעוד דקה';
  if (!online()) return 'אין אינטרנט כרגע';
  return 'לא הצלחתי. אפשר לנסות שוב או לכתוב במילים';
}
function mealItems(m) {
  return m.items.map((x) => ({ food: APP.libById.get(x.foodId), grams: x.grams, portion: x.portion }))
    .filter((x) => x.food).map((x) => ({ ...x, food: S.viewLib(x.food) }));
}
function mealKcal(m) { return mealItems(m).reduce((a, x) => a + C.nutrition(x.food.per100, x.grams).k, 0); }
/* A fixed meal opens as a ticked checklist: untick what she skipped today,
   change an amount, or add something extra. The saved meal stays as it is. */
function logMealFlow(m, { slot, date, onSaved } = {}) {
  const s = slot || nowSlot();
  openConfirmList(mealItems(m), {
    title: m.name, slot: s, date, mealId: m.id, mealName: m.name, checklist: true, saveLabel: 'אכלתי',
    onSaved: async (entries) => {
      m.useCount = (m.useCount || 0) + 1; m.lastUsed = Date.now();
      m.slotCounts = m.slotCounts || { breakfast: 0, lunch: 0, dinner: 0, snack: 0 };
      m.slotCounts[entries[0] ? entries[0].slot : s] = (m.slotCounts[entries[0] ? entries[0].slot : s] || 0) + 1;
      await DB.put('meals', m);
      if (onSaved) onSaved(entries); else goHome();
    },
  });
}

/* ================= recipes & ready meals ================= */
async function viewRecipes(parts, params) {
  const tab = params.tab === 'meals' ? 'meals' : 'recipes';
  setTitle('מתכונים ומנות');
  let html = `<div class="seg" style="margin-bottom:12px">
    <button class="${tab === 'recipes' ? 'on' : ''}" data-act="tab" data-t="recipes">מתכונים</button>
    <button class="${tab === 'meals' ? 'on' : ''}" data-act="tab" data-t="meals">ארוחות קבועות</button></div>`;
  if (tab === 'recipes') {
    html += `<p class="note" style="margin:0 4px 10px">מתכון הוא מאכל שבישלת בעצמך, כמו הדג שלך. כותבים אותו פעם אחת, ואחר כך רק רושמים כמה גרם אכלת.</p>
      <a class="btn block soft" href="#/recipe/new" style="margin-bottom:12px">${icon('plus')}מתכון חדש</a>`;
    const rs = [...APP.recipes].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    html += rs.length ? rs.map((r) => {
      const f = APP.lib.find((x) => x.recipeId === r.id && !x.hidden);
      return `<div class="item" data-act="open" data-id="${r.id}">${dot(r.per100.k, false)}
        <div class="nm"><div class="t">${esc(r.name)}</div><div class="s">ל-100 גרם: <span class="n">${fmt(r.per100.k)}</span> קלוריות · ${r.ingredients.length} רכיבים</div></div>
        ${f ? `<button class="btn small soft" data-act="log" data-id="${f.id}">לרשום</button>` : ''}</div>`;
    }).join('') : `<div class="empty">${icon('book', 'lg')}<br>עוד אין מתכונים</div>`;
  } else {
    html += `<p class="note" style="margin:0 4px 10px">ארוחה קבועה היא כמה מאכלים שאוכלים יחד, כמו ארוחת הבוקר הרגילה. נרשמת בלחיצה אחת. אפשר גם לשמור מנה ישר ממסך היום.</p>
      <a class="btn block soft" href="#/meal/new" style="margin-bottom:12px">${icon('plus')}ארוחה חדשה</a>`;
    const ms = [...APP.meals].sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0));
    html += ms.length ? ms.map((m) => `<div class="item" data-act="openmeal" data-id="${m.id}">${icon('book')}
        <div class="nm"><div class="t">${esc(m.name)}</div><div class="s">${m.items.length} מאכלים · <span class="n">${fmt(mealKcal(m))}</span> קלוריות</div></div>
        <button class="btn small soft" data-act="logmeal" data-id="${m.id}">לרשום</button></div>`).join('')
      : `<div class="empty">${icon('book', 'lg')}<br>עוד אין ארוחות קבועות</div>`;
  }
  setView(html);
  VIEW.onclick = (ev) => {
    const b = ev.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act;
    if (act === 'tab') location.replace('#/recipes?tab=' + b.dataset.t);
    else if (act === 'log') { ev.stopPropagation(); openFoodSheet(S.viewLib(APP.libById.get(b.dataset.id)), { returnTo: '#/' }); }
    else if (act === 'open') location.hash = '#/recipe/' + b.dataset.id;
    else if (act === 'openmeal') location.hash = '#/meal/' + b.dataset.id;
    else if (act === 'logmeal') { ev.stopPropagation(); logMealFlow(APP.meals.find((m) => m.id === b.dataset.id)); }
  };
}

async function viewRecipe(parts) {
  const id = parts[1] || 'new';
  if (!APP.draft || APP.draft.kind !== 'recipe' || APP.draft.id !== id) {
    if (id === 'new') {
      APP.draft = { kind: 'recipe', id, name: '', ingredients: [], cookedWeight: '', portionGrams: '' };
    } else {
      const r = APP.recipes.find((x) => x.id === id);
      if (!r) { location.replace('#/recipes'); return; }
      APP.draft = { kind: 'recipe', id, name: r.name, ingredients: r.ingredients.map((x) => ({ ...x })),
        cookedWeight: r.cookedWeight || '', portionGrams: r.portion ? r.portion.grams : '' };
    }
  }
  const d = APP.draft;
  setTitle(id === 'new' ? 'מתכון חדש' : 'עריכת מתכון');
  const summary = () => {
    const rn = C.recipeNutrition(d.ingredients, d.cookedWeight);
    if (!d.ingredients.length) return '<div class="faint center">מוסיפים רכיבים ורואים כאן את הערכים</div>';
    return `<div class="spread"><span class="bold">בכל המתכון</span><span><b class="n">${fmt(rn.total.k)}</b> קלוריות · <span class="n">${fmt(rn.weight)}</span> גרם</span></div>
      <div class="preview">${dot(rn.per100.k, false)}<span class="dnum">${fmt(rn.per100.k)}</span><span class="muted bold">קלוריות ל-100 גרם</span></div>
      <div class="macros">${macrosHtml(rn.per100)}</div>
      ${num(d.portionGrams) ? `<div class="center small" style="margin-top:6px">מנה של <span class="n">${fmt(num(d.portionGrams))}</span> גרם = <b class="n">${fmt(rn.per100.k * num(d.portionGrams) / 100)}</b> קלוריות</div>` : ''}
      ${!num(d.cookedWeight) ? '<div class="faint center" style="margin-top:6px">בלי משקל אחרי בישול, החישוב לפי משקל הרכיבים</div>' : ''}`;
  };
  const ingHtml = () => d.ingredients.map((x, i) => `<div class="confirmrow">${dot(x.per100.k, x.liquid)}
      <div class="nm"><div class="t">${esc(x.name)}</div><div class="s">${x.portion ? `${esc(countLabel(x.portion.name, x.portion.count))}` : ''}</div></div>
      <input class="num" inputmode="numeric" data-ing="${i}" value="${Math.round(x.grams)}" aria-label="גרמים">
      <span class="k n" id="ik${i}">${fmt(C.nutrition(x.per100, x.grams).k)}</span>
      <button class="iconbtn" data-act="rm" data-i="${i}" aria-label="הסרה">${icon('x')}</button></div>`).join('');
  setView(`
    <label class="field"><span>שם המתכון</span><input id="rname" value="${esc(d.name)}" placeholder="למשל: דג ברוטב עגבניות"></label>
    <div class="card">
      <h3>רכיבים</h3>
      <div id="ings">${ingHtml() || '<div class="faint">עוד אין רכיבים</div>'}</div>
      <button class="btn block soft" data-act="adding" style="margin-top:10px">${icon('plus')}להוסיף רכיב</button>
      <div class="divider"></div>
      <div class="bold small" style="margin-bottom:6px">או לכתוב כמה רכיבים ביחד</div>
      <textarea id="rtext" rows="2" placeholder="600 גרם דניס, 4 עגבניות, 2 כפות שמן זית"></textarea>
      <button class="btn block ghost" data-act="rtext" style="margin-top:8px">להוסיף מהטקסט</button>
    </div>
    <div class="card">
      <label class="field"><span>משקל כל המתכון אחרי הבישול (גרם)</span>
        <input class="num" id="rcook" inputmode="numeric" value="${esc(d.cookedWeight)}">
        <small>לא חובה, אבל מדויק יותר: בבישול מים מתאדים. שוקלים את הסיר המלא ומורידים את משקל הסיר.</small></label>
      <label class="field"><span>כמה שוקלת מנה רגילה שלך (גרם)</span>
        <input class="num" id="rportion" inputmode="numeric" value="${esc(d.portionGrams)}">
        <small>לא חובה. אם ממלאים, אפשר לרשום "מנה" בלחיצה.</small></label>
    </div>
    <div class="card gold" id="rsum">${summary()}</div>
    <button class="btn block" data-act="save">${icon('check')}לשמור את המתכון</button>
    ${id !== 'new' ? `<div class="center"><button class="linkbtn" data-act="remove" style="color:var(--bad)">${icon('trash', 'sm')}להסיר את המתכון</button></div>` : ''}
  `);
  const refreshSum = () => { $('#rsum').innerHTML = summary(); };
  VIEW.oninput = (ev) => {
    const el = ev.target;
    if (el.id === 'rname') d.name = el.value;
    else if (el.id === 'rcook') { d.cookedWeight = el.value; refreshSum(); }
    else if (el.id === 'rportion') { d.portionGrams = el.value; refreshSum(); }
    else if (el.dataset.ing != null) {
      const x = d.ingredients[+el.dataset.ing];
      x.grams = Math.max(0, num(el.value) || 0); x.portion = null;
      $('#ik' + el.dataset.ing).textContent = fmt(C.nutrition(x.per100, x.grams).k);
      refreshSum();
    }
  };
  const toIng = (view, grams, portion) => ({ foodId: view.src === 'lib' ? view.id : null, mohCode: view.mohCode || null,
    name: view.name, grams: Math.round(grams), per100: { ...view.per100 }, liquid: !!view.liquid, portion: portion || null });
  VIEW.onclick = async (ev) => {
    const b = ev.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act;
    if (act === 'rm') { d.ingredients.splice(+b.dataset.i, 1); rerender(); }
    else if (act === 'adding') {
      openPicker({ title: 'איזה רכיב?', onPick: (view) => openFoodSheet(view, { mode: 'pick', pickLabel: 'להוסיף למתכון',
        onDone: ({ view: v, grams, portion }) => { d.ingredients.push(toIng(v, grams, portion)); rerender(); } }) });
    } else if (act === 'rtext') {
      const text = $('#rtext').value.trim(); if (!text) { toast('כתבי רכיבים'); return; }
      let items = null;
      if (window.AI && AI.enabled() && APP.ui.aiEnabled !== false && online()) { try { items = await AI.describe(text, libFoods()); } catch (_) {} }
      if (!items || !items.length) items = Parse.parse(text, { lib: libViews(), moh: await loadMoh().catch(() => []) });
      openConfirmList(items, { mode: 'pick', title: 'רכיבים', saveLabel: 'להוסיף למתכון',
        onDone: (list) => { list.forEach((x) => d.ingredients.push(toIng(x.food, x.grams, x.portion))); d.rtextDone = true; rerender(); } });
    } else if (act === 'save') {
      if (!d.name.trim()) { toast('צריך שם למתכון'); $('#rname').focus(); return; }
      if (!d.ingredients.length) { toast('צריך לפחות רכיב אחד'); return; }
      const rn = C.recipeNutrition(d.ingredients, d.cookedWeight);
      const portion = num(d.portionGrams) ? { name: 'מנה', grams: num(d.portionGrams) } : null;
      const rid = id === 'new' ? uid('r') : id;
      const recipe = { id: rid, name: d.name.trim(), ingredients: d.ingredients, cookedWeight: num(d.cookedWeight) || null,
        portion, per100: rn.per100, updatedAt: Date.now() };
      await DB.put('recipes', recipe);
      APP.recipes = APP.recipes.filter((r) => r.id !== rid).concat(recipe);
      let food = APP.lib.find((f) => f.recipeId === rid);
      if (food) Object.assign(food, { name: recipe.name, per100: rn.per100, portions: portion ? [portion] : [], hidden: false });
      else food = newFood({ name: recipe.name, per100: rn.per100, portions: portion ? [portion] : [], source: 'recipe', recipeId: rid });
      await putFood(food);
      APP.draft = null;
      toast('המתכון נשמר. הוא מופיע עכשיו במאכלים שלך');
      location.hash = '#/recipes';
    } else if (act === 'remove') {
      const body = openModal(`<h3>להסיר את "${esc(d.name)}"?</h3><p class="note">רישומים קודמים יישארו כמו שהם.</p>
        <button class="btn block danger" data-x="yes">${icon('trash')}כן, להסיר</button>
        <button class="btn block ghost" data-x="no" style="margin-top:8px">ביטול</button>`);
      body.onclick = async (e2) => {
        const x = e2.target.closest('[data-x]'); if (!x) return;
        if (x.dataset.x === 'no') { closeModal(); return; }
        await DB.del('recipes', id);
        APP.recipes = APP.recipes.filter((r) => r.id !== id);
        const food = APP.lib.find((f) => f.recipeId === id);
        if (food) { food.hidden = true; await putFood(food); }
        APP.draft = null; closeModal(); toast('הוסר'); go('#/recipes');
      };
    }
  };
}

async function viewMeal(parts) {
  const id = parts[1] || 'new';
  if (!APP.draft || APP.draft.kind !== 'meal' || APP.draft.id !== id) {
    if (id === 'new') APP.draft = { kind: 'meal', id, name: '', items: [] };
    else {
      const m = APP.meals.find((x) => x.id === id);
      if (!m) { location.replace('#/recipes?tab=meals'); return; }
      APP.draft = { kind: 'meal', id, name: m.name, items: m.items.map((x) => ({ ...x })) };
    }
  }
  const d = APP.draft;
  setTitle(id === 'new' ? 'ארוחה קבועה חדשה' : 'עריכת ארוחה');
  const rows = d.items.map((x, i) => {
    const f = APP.libById.get(x.foodId);
    if (!f) return '';
    return `<div class="confirmrow">${dot(f.per100.k, f.liquid)}
      <div class="nm"><div class="t">${esc(f.name)}</div><div class="s">${x.portion ? `${esc(countLabel(x.portion.name, x.portion.count))}` : ''}</div></div>
      <input class="num" inputmode="numeric" data-it="${i}" value="${Math.round(x.grams)}">
      <span class="k n" id="mk${i}">${fmt(C.nutrition(f.per100, x.grams).k)}</span>
      <button class="iconbtn" data-act="rm" data-i="${i}" aria-label="הסרה">${icon('x')}</button></div>`;
  }).join('');
  const total = () => d.items.reduce((a, x) => { const f = APP.libById.get(x.foodId); return a + (f ? C.nutrition(f.per100, x.grams).k : 0); }, 0);
  setView(`
    <label class="field"><span>שם הארוחה</span><input id="mname" value="${esc(d.name)}" placeholder="למשל: ארוחת בוקר רגילה"></label>
    <div class="card"><h3>מה יש בה</h3>${rows || '<div class="faint">עוד ריקה</div>'}
      <button class="btn block soft" data-act="add" style="margin-top:10px">${icon('plus')}להוסיף מאכל</button>
      <div class="spread" style="margin-top:12px"><span class="bold">סה״כ</span><b><span class="dnum big" id="mtot">${fmt(total())}</span> קלוריות</b></div></div>
    <button class="btn block" data-act="save">${icon('check')}לשמור</button>
    ${id !== 'new' ? `<button class="btn block ghost" data-act="lognow" style="margin-top:10px">${icon('plus')}לרשום עכשיו</button>
      <div class="center"><button class="linkbtn" data-act="remove" style="color:var(--bad)">${icon('trash', 'sm')}להסיר את הארוחה</button></div>` : ''}
  `);
  VIEW.oninput = (ev) => {
    if (ev.target.id === 'mname') d.name = ev.target.value;
    if (ev.target.dataset.it != null) {
      const x = d.items[+ev.target.dataset.it]; x.grams = Math.max(0, num(ev.target.value) || 0); x.portion = null;
      const f = APP.libById.get(x.foodId);
      $('#mk' + ev.target.dataset.it).textContent = fmt(C.nutrition(f.per100, x.grams).k);
      $('#mtot').textContent = fmt(total());
    }
  };
  const persist = async () => {
    if (!d.name.trim()) { toast('צריך שם למנה'); return null; }
    if (!d.items.length) { toast('צריך לפחות מאכל אחד'); return null; }
    const old = APP.meals.find((m) => m.id === id);
    const meal = { id: id === 'new' ? uid('m') : id, name: d.name.trim(), items: d.items, useCount: old ? old.useCount : 0, lastUsed: old ? old.lastUsed : 0 };
    await DB.put('meals', meal);
    APP.meals = APP.meals.filter((m) => m.id !== meal.id).concat(meal);
    return meal;
  };
  VIEW.onclick = async (ev) => {
    const b = ev.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act;
    if (act === 'rm') { d.items.splice(+b.dataset.i, 1); rerender(); }
    else if (act === 'add') {
      openPicker({ onPick: (view) => openFoodSheet(view, { mode: 'pick', pickLabel: 'להוסיף לארוחה',
        onDone: async ({ view: v, grams, portion }) => { const f = await ensureLibFood(v); d.items.push({ foodId: f.id, name: f.name, grams: Math.round(grams), portion }); rerender(); } }) });
    } else if (act === 'save') {
      const m = await persist(); if (!m) return;
      APP.draft = null; toast('נשמר'); location.hash = '#/recipes?tab=meals';
    } else if (act === 'lognow') {
      const m = await persist(); if (!m) return;
      APP.draft = null; logMealFlow(m);
    } else if (act === 'remove') {
      await DB.del('meals', id);
      APP.meals = APP.meals.filter((m) => m.id !== id);
      APP.draft = null; toast('הארוחה הוסרה'); location.hash = '#/recipes?tab=meals';
    }
  };
}

/* ================= progress ================= */
async function viewProgress() {
  const ctx = await loadContext();
  const t = ctx.t;
  setTitle('התקדמות');
  const base = { today: t, weights: ctx.weights, measurements: ctx.measurements, totalsMap: ctx.totals, closedSet: ctx.closedSet, profile: APP.profile };
  const wins = C.wins({ ...base, target: ctx.target, proteinGoal: ctx.pGoal }).slice(0, 2);
  const ms = C.milestones(base);
  const seen = new Set(APP.ui.milestonesSeen || []);
  const fresh = ms.filter((m) => !seen.has(m.id));
  const scaleNote = C.scaleNote(base);
  const todayW = ctx.weights.find((w) => w.date === t);
  const waists = ctx.measurements.filter((m) => m.waistCm).sort((a, b) => (a.date < b.date ? -1 : 1));
  const avg7 = C.avgWindow(ctx.weights, t, 7);
  const avg28 = C.avgWindow(ctx.weights, C.addDays(t, -28), 7);
  const avgPrev = C.avgWindow(ctx.weights, C.addDays(t, -7), 7);
  const from = [APP.profile.startDate || t, C.addDays(t, -44)].sort().pop();
  const series = C.weightSeries(ctx.weights, from, t);
  const cal = C.calibration({ totalsMap: ctx.totals, weights: ctx.weights, profile: APP.profile, today: t, kg: ctx.kg });
  const showCal = cal && cal.newTdee && (!APP.ui.lastCalibrationAt || C.diffDays(APP.ui.lastCalibrationAt, t) >= 14);
  const expected = C.expectedWeeklyLoss(C.effectiveDeficit(APP.profile, ctx.kg, t));

  let html = '';
  if (fresh.length) {
    html += `<div class="card gold center"><div style="color:var(--gold)">${icon('trophy', 'lg')}</div>
      <h3 style="margin:6px 0">${fresh.map((m) => esc(m.text)).join(' · ')}</h3>
      <p class="note">זה לא מקרה. זה מה שקורה כשרושמים ומתמידים.</p></div>`;
  }
  html += `<div class="card gold"><h3 class="row">${icon('trophy')}הניצחון של השבוע</h3>
    ${wins.map((w) => `<div class="win">${icon(w.icon)}<div class="t">${esc(w.text)}</div></div>`).join('')}</div>`;
  if (scaleNote) html += `<div class="card flat"><div class="row" style="align-items:flex-start">${icon('bulb')}<span class="note grow" style="color:var(--text)">${esc(scaleNote)}</span></div></div>`;

  html += `<div class="card"><h3>מדידה</h3>
    <div class="grid2">
      <label class="field"><span>משקל היום (ק״ג)</span><input class="num" id="pw" inputmode="decimal" value="${todayW ? todayW.kg : ''}"></label>
      <label class="field"><span>מותניים (ס״מ)</span><input class="num" id="pwaist" inputmode="decimal" value="${waists.length && waists[waists.length - 1].date === t ? waists[waists.length - 1].waistCm : ''}"></label>
    </div>
    <button class="btn block" data-act="save">${icon('check')}לשמור</button>
    <div class="faint center" style="margin-top:6px">היקף מספיק פעם בשבוע, בגובה הטבור</div></div>`;

  html += `<div class="card"><h3>המשקל</h3>
    ${series.length >= 2 ? `<div class="chartbox" dir="ltr">${weightChartSvg(series)}</div>
      <div class="row small muted" style="justify-content:center;gap:16px;margin-top:4px">
        <span class="row" style="gap:5px"><span class="dot" style="background:var(--line)"></span>שקילה</span>
        <span class="row" style="gap:5px"><span class="dot" style="background:var(--accent)"></span>ממוצע שבועי</span></div>`
      : `<div class="empty small">${icon('scale', 'lg')}<br>אחרי שתי שקילות יופיע כאן גרף</div>`}
    <div class="grid3" style="margin-top:12px">
      <div class="stat"><div class="l">ממוצע שבועי</div><div class="v dnum">${avg7 != null ? avg7.toFixed(1) : '—'}</div><div class="s">ק״ג</div></div>
      <div class="stat"><div class="l">השבוע</div><div class="v dnum">${avg7 != null && avgPrev != null ? signed(avg7 - avgPrev) : '—'}</div><div class="s">צפוי ${fmt1(-expected)}</div></div>
      <div class="stat"><div class="l">4 שבועות</div><div class="v dnum">${avg7 != null && avg28 != null ? signed(avg7 - avg28) : '—'}</div><div class="s">ק״ג</div></div>
    </div></div>`;

  if (waists.length) {
    const first = waists[0], last = waists[waists.length - 1];
    html += `<div class="card"><h3 class="row">${icon('tape')}היקף מותניים</h3>
      <div class="spread"><span>עכשיו <b class="dnum big">${fmt1(last.waistCm)}</b> ס״מ</span>
      ${waists.length > 1 ? `<span class="pill ${first.waistCm > last.waistCm ? 'good' : ''}">מאז ההתחלה <span class="n">${signed(last.waistCm - first.waistCm)}</span></span>` : ''}</div>
      <div class="chips wrap" style="margin-top:8px">${waists.slice(-5).reverse().map((m) => `<span class="pill"><bdi>${fmtDateShort(m.date)}</bdi><b class="n">${fmt1(m.waistCm)}</b></span>`).join('')}</div></div>`;
  }

  if (showCal) {
    const lower = cal.newTdee < cal.cur;
    const atFloor = cal.newTarget === ctx.target;
    html += `<div class="card soft"><h3 class="row">${icon('bulb')}כיול לפי הגוף שלך</h3>
      <p class="note" style="color:var(--text)">לפי מה שרשמת והמשקל ב-14 הימים האחרונים, הגוף שלך שורף בערך <b class="n">${fmt(cal.tdeeActual)}</b> קלוריות ביום.
      ${lower ? 'זה פחות ממה שהנוסחה חשבה. זה לא כישלון, זה מידע, והוא יכול להסביר האטה בירידה.' : 'זה יותר ממה שחשבנו, כלומר אפשר לאכול קצת יותר ועדיין לרדת.'}</p>
      ${atFloor
        ? `<p class="note" style="color:var(--text)">היעד כבר במינימום של <span class="n">1,200</span>, אז לא מורידים אותו. מה שכן עוזר: חלבון בכל ארוחה, הרבה ירקות, ולרשום גם את הקטנים (שמן, רטבים, ביס מהצלחת).</p>
          <button class="btn block ghost" data-act="calno" style="margin-top:8px">הבנתי</button>`
        : `<p class="note" style="color:var(--text)">מומלץ יעד יומי חדש: <b class="n">${fmt(cal.newTarget)}</b> (במקום <span class="n">${fmt(ctx.target)}</span>).</p>
          <div class="row" style="margin-top:8px"><button class="btn grow" data-act="calok">לעדכן יעד</button><button class="btn ghost" data-act="calno">לא עכשיו</button></div>`}
    </div>`;
  }

  html += `<div class="card flat"><h3 class="row">${icon('bulb')}למה המשקל קופץ?</h3>
    <p class="note">בשבועיים הראשונים יורדים בעיקר מים, ולכן זה מהיר. אחר כך יורד שומן, בערך חצי קילו בשבוע. המשקל של יום אחד יכול לקפוץ בקילו בגלל מלח, אוכל שעוד בבטן או מים, ולכן מסתכלים על הממוצע השבועי ועל ההיקף.</p></div>`;
  if (ms.length) {
    html += `<h2 class="section">${icon('trophy')}אבני דרך</h2><div class="chips wrap">${ms.map((m) => `<span class="pill gold">${esc(m.text)}</span>`).join('')}</div>`;
  }
  html += `<div style="margin-top:16px">
    <a class="linkrow" href="#/history">${icon('calendar')}היסטוריה${icon('chev', 'chev')}</a>
    <a class="linkrow" href="#/insights">${icon('bulb')}תובנות${icon('chev', 'chev')}</a></div>`;
  setView(html);
  if (fresh.length) { vibrate([30, 50, 30]); saveUi({ milestonesSeen: [...seen, ...fresh.map((m) => m.id)] }); }

  VIEW.onclick = async (ev) => {
    const b = ev.target.closest('[data-act]'); if (!b) return;
    if (b.dataset.act === 'save') {
      const kg = num($('#pw').value), waist = num($('#pwaist').value);
      if (kg == null && waist == null) { toast('אין מה לשמור'); return; }
      if (kg != null && (kg < 30 || kg > 300)) { toast('המשקל נראה לא נכון'); return; }
      if (kg != null) await DB.put('weights', { date: t, kg: C.r1(kg) });
      if (waist != null) await DB.put('measurements', { date: t, waistCm: C.r1(waist) });
      afterDataChange(t); vibrate(); toast(savedToast(ctx, { kg, waist }) || 'נשמר'); rerender();
    } else if (b.dataset.act === 'calok') {
      await saveProfile({ tdeeActual: cal.newTdee, targetOverride: null });
      await saveUi({ lastCalibrationAt: t });
      toast('היעד עודכן ל-' + fmt(cal.newTarget)); rerender();
    } else if (b.dataset.act === 'calno') {
      await saveUi({ lastCalibrationAt: t }); rerender();
    }
  };
}
function signed(x) {
  const v = Math.round(x * 10) / 10;
  if (v === 0) return '0';
  return (v > 0 ? '+' : '−') + fmt1(Math.abs(v));
}
function weightChartSvg(series) {
  const W = 340, H = 170, L = 34, R = 10, T = 12, B = 24;
  const d0 = series[0].date, d1 = series[series.length - 1].date;
  const span = Math.max(1, C.diffDays(d0, d1));
  const vals = series.flatMap((s) => [s.kg, s.avg]).filter((v) => v != null);
  let lo = Math.min(...vals) - 0.4, hi = Math.max(...vals) + 0.4;
  if (hi - lo < 2) { const m = (hi + lo) / 2; lo = m - 1; hi = m + 1; }
  const x = (d) => L + (C.diffDays(d0, d) / span) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const ticks = [lo + (hi - lo) * 0.15, (lo + hi) / 2, hi - (hi - lo) * 0.15];
  const avgPath = series.filter((s) => s.avg != null).map((s, i) => `${i ? 'L' : 'M'}${x(s.date).toFixed(1)},${y(s.avg).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="גרף משקל">
    ${ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="var(--hair)" stroke-width="1"/>
      <text x="${L - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="var(--faint)" font-family="Heebo">${v.toFixed(1)}</text>`).join('')}
    ${series.map((s) => `<circle cx="${x(s.date).toFixed(1)}" cy="${y(s.kg).toFixed(1)}" r="3.2" fill="var(--line)"/>`).join('')}
    <path d="${avgPath}" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <text x="${L}" y="${H - 6}" font-size="11" fill="var(--faint)" font-family="Heebo">${fmtDateShort(d0)}</text>
    <text x="${W - R}" y="${H - 6}" text-anchor="end" font-size="11" fill="var(--faint)" font-family="Heebo">${fmtDateShort(d1)}</text>
  </svg>`;
}

/* ================= history ================= */
async function viewHistory() {
  const ctx = await loadContext();
  const t = ctx.t;
  setTitle('היסטוריה');
  let html = '';
  for (let w = 0; w < 8; w++) {
    const ws = C.addDays(C.weekStart(t), -7 * w);
    const days = [];
    for (let i = 6; i >= 0; i--) { const d = C.addDays(ws, i); if (d <= t) days.push(d); }
    const wa = C.weekAverage(ctx.totals, ctx.closedSet, days[0], t);
    const any = days.some((d) => ctx.totals.has(d));
    if (!any && w > 1) continue;
    html += `<h2 class="section" style="justify-content:space-between"><span>${fmtDateShort(ws)}–${fmtDateShort(C.addDays(ws, 6))}</span>
      ${wa ? `<span class="pill ${wa.avg <= ctx.target ? 'good' : ''}">ממוצע <span class="n">${fmt(wa.avg)}</span></span>` : ''}</h2>`;
    for (const d of days) {
      const tt = ctx.totals.get(d);
      html += `<a class="item" href="#/day/${d}" style="text-decoration:none;color:inherit">
        <div class="nm"><div class="t">${relDay(d)}</div>
        ${tt ? `<div class="bar ${tt.k > ctx.target ? 'soft' : 'kcal'}" style="margin-top:6px;height:8px"><div style="width:${Math.min(100, tt.k / ctx.target * 100)}%;${tt.k <= ctx.target ? 'background:var(--good)' : ''}"></div></div>` : '<div class="s">לא נרשם</div>'}</div>
        <div class="end">${tt ? `<b class="n">${fmt(tt.k)}</b>` : ''}${ctx.closedSet.has(d) ? ` <span style="color:var(--good)">${icon('check', 'sm')}</span>` : ''}</div></a>`;
    }
  }
  setView(html || `<div class="empty">${icon('calendar', 'lg')}<br>עוד אין היסטוריה</div>`);
}

/* ================= insights ================= */
async function viewInsights() {
  const t = today();
  setTitle('תובנות');
  const from = C.addDays(t, -29);
  const [entries, days] = await Promise.all([DB.range('entries', 'date', from, t), DB.all('days')]);
  const totals = C.dayTotals(entries);
  const logged = [...totals.keys()].filter((d) => d !== t);
  if (logged.length < 3) {
    setView(`<div class="empty">${icon('bulb', 'lg')}<br>אחרי כמה ימים של רישום יופיעו כאן תובנות: באיזו ארוחה הולכות רוב הקלוריות, איזה יום בשבוע כבד, ומה המאכלים הכי "יקרים".</div>`);
    return;
  }
  const allK = logged.reduce((a, d) => a + totals.get(d).k, 0);
  const bySlot = C.SLOTS.map((s) => [s, logged.reduce((a, d) => a + (totals.get(d).slots[s] || 0), 0)]);
  const wd = [0, 1, 2, 3, 4, 5, 6].map((i) => {
    const ds = logged.filter((d) => C.parseYmd(d).getDay() === i);
    return [i, ds.length ? ds.reduce((a, d) => a + totals.get(d).k, 0) / ds.length : null];
  });
  const maxWd = Math.max(...wd.map((x) => x[1] || 0));
  const byFood = new Map();
  for (const e of entries) { if (e.date === t) continue; const key = e.foodId || e.name; const cur = byFood.get(key) || { name: e.name, k: 0, n: 0 }; cur.k += e.k; cur.n += 1; byFood.set(key, cur); }
  const top = [...byFood.values()].sort((a, b) => b.k - a.k).slice(0, 10);
  const notes = days.filter((d) => d.coachNote && d.date >= from).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 5);
  const bigSlot = bySlot.slice().sort((a, b) => b[1] - a[1])[0];

  setView(`
    <div class="card"><h3>ב-30 הימים האחרונים</h3>
      <div class="spread"><span>ימי רישום</span><b><span class="n">${logged.length}</span> מתוך 30</b></div>
      <div class="spread"><span>ממוצע ביום</span><b class="n">${fmt(allK / logged.length)}</b></div></div>
    <div class="card"><h3>איפה הולכות הקלוריות</h3>
      ${bySlot.map(([s, k]) => `<div class="hbar"><span class="l">${C.SLOT_HE[s]}</span><div class="b"><div style="width:${allK ? k / allK * 100 : 0}%"></div></div><span class="v n">${allK ? Math.round(k / allK * 100) : 0}%</span></div>`).join('')}
      ${bigSlot && allK && bigSlot[1] / allK >= 0.45 ? `<p class="note" style="margin-top:8px">${Math.round(bigSlot[1] / allK * 100)}% מהקלוריות הולכות ל${C.SLOT_HE[bigSlot[0]]}. כאן השינוי הקטן ביותר ישפיע הכי הרבה.</p>` : ''}</div>
    <div class="card"><h3>לפי יום בשבוע</h3>
      ${wd.map(([i, k]) => `<div class="hbar"><span class="l">${DAY_FULL[i]}</span><div class="b"><div style="width:${k ? k / maxWd * 100 : 0}%"></div></div><span class="v n">${k ? fmt(k) : '—'}</span></div>`).join('')}</div>
    <div class="card"><h3>המאכלים שתורמים הכי הרבה</h3>
      ${top.map((f) => `<div class="hbar"><span class="l" style="width:auto;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(shortName(f.name))}</span><span class="v n">${fmt(f.k)}</span></div>`).join('')}
      <p class="faint" style="margin-top:6px">סה״כ קלוריות מכל מאכל בחודש</p></div>
    ${notes.length ? `<div class="card gold"><h3 class="row">${icon('sparkle')}מה נאמר לאחרונה</h3>${notes.map((n) => `<p class="note" style="color:var(--text)"><b>${fmtDateShort(n.date)}</b> ${esc(n.coachNote)}</p>`).join('')}</div>` : ''}
  `);
}

/* ================= more / settings / backup ================= */
async function viewMore() {
  setTitle('עוד');
  const waiting = ((await DB.loadSettings()).requests || []).filter((r) => !r.sentAt).length;
  setView(`<div class="card" style="padding:4px 14px">
    <a class="linkrow" href="#/guide">${icon('list')}מדריך לאפליקציה${icon('chev', 'chev')}</a>
    <a class="linkrow" href="#/requests" style="border:none">${icon('pen')}<span class="grow">בקשות לדניאל</span>${waiting ? `<span class="pill gold"><span class="n">${waiting}</span> לשליחה</span>` : ''}${icon('chev', 'chev')}</a></div>
    <div class="card" style="padding:4px 14px">
    <a class="linkrow" href="#/history">${icon('calendar')}היסטוריה${icon('chev', 'chev')}</a>
    <a class="linkrow" href="#/insights">${icon('bulb')}תובנות${icon('chev', 'chev')}</a>
    <a class="linkrow" href="#/recipes?tab=meals">${icon('book')}ארוחות קבועות${icon('chev', 'chev')}</a>
    <a class="linkrow" href="#/settings">${icon('gear')}הגדרות ויעד${icon('chev', 'chev')}</a>
    <a class="linkrow" href="#/backup" style="border:none">${icon('cloud')}גיבוי ושחזור${icon('chev', 'chev')}</a></div>
    <p class="faint center">צלחת · גרסה <span class="n">${esc(CFG.VERSION)}</span></p>`);
}

/* ================= guide ================= */
/* Two parts. "תראי לי איך": each task runs a guided tour on the real screen
   (tour.js), so she never has to remember where a button is. "כדאי לדעת":
   the few ideas a button cannot show, one short fold each. */
async function viewGuide() {
  setTitle('מדריך');
  const facts = [
    ['leaf', 'מה האפליקציה עושה', `
      <p>רושמים מה אוכלים, ורואים כמה נשאר עד היעד של היום. היעד מחושב במיוחד בשבילך, ואחרי שלושה שבועות האפליקציה בודקת מה קורה בפועל ומציעה לתקן אותו.</p>
      <p>הכול נשמר רק בטלפון שלך, ומגובה לבד.</p>`],
    ['home', 'העיגול במסך הראשי', `
      <p>העיגול מראה כמה נשאר לאכול היום. ירוק זה מצוין, צהוב זה קרוב ליעד. אחרי ארבע אחר הצהריים כתוב בו כמה נשאר לערב.</p>`],
    ['moon', 'יום שנגמר מעל היעד', `
      <p>זה בסדר גמור. מה שקובע הוא הממוצע של השבוע, ומחר יום חדש.</p>`],
    ['scale', 'המשקל קופץ', `
      <p>זה נורמלי. מים ומלח מזיזים קילו ויותר מיום ליום. לכן האפליקציה מסתכלת על הממוצע של שבוע ועל היקף המותניים.</p>`],
    ['walk', 'הליכה וצעדים', `
      <p>במסך היום, מתחת לארוחות, מסמנים "יצאתי להליכה" ורושמים את מספר הצעדים של היום מתוך ${esc(CFG.STEPS_APP || 'אפליקציית הצעדים')}. האפליקציה מחשבת כמה קלוריות הצעדים שרפו, לפי המשקל והגובה שלך.</p>
      <p>אם ב־${esc(CFG.STEPS_APP || 'אפליקציית הצעדים')} מופיע מספר קלוריות אחר, זה בסדר: כל אפליקציה מחשבת אחרת. כאן סופרים רק את מה שההליכה הוסיפה, מעבר למה שהגוף שורף ממילא במנוחה.</p>
      <p>היעד של האוכל לא משתנה בגלל הליכה. ההליכה היא תוספת שעוזרת לרדת מהר יותר.</p>`],
    ['bulb', 'הנקודה הצבעונית ליד מאכל', `
      <p>ירוק זה קל, צהוב זה בינוני, כתום זה עשיר בקלוריות. שום דבר לא אסור, כדאי לשים לב לכמות.</p>`],
    ['gear', 'הטקסט קטן מדי', `
      <p>ב"עוד" ואז "הגדרות ויעד" יש "גודל טקסט". בוחרים גדול או ענק.</p>`],
  ];
  setView(`
    <div class="card soft"><h3>לומדים תוך כדי</h3>
      <p class="note" style="color:var(--text)">בוחרים מה רוצים לעשות, והאפליקציה מראה על המסך איפה ללחוץ, צעד אחרי צעד. עושים את זה באמת, לא רק קוראים.</p>
      <p class="note">בכל מסך יש גם ${icon('help', 'sm')} למעלה, לעזרה במסך הזה.</p></div>
    <h2 class="section">${icon('sparkle')}תראי לי איך</h2>
    <div class="tasks">${Tour.TOURS.map((t) => `<button class="task" data-tour="${t.id}">
      <span class="tic">${icon(t.icon)}</span>
      <span class="grow"><span class="tt">${esc(t.title)}</span><br><span class="ts">${esc(t.sub)}</span></span>
      <span class="go">${icon('chev')}</span></button>`).join('')}</div>
    <h2 class="section">${icon('bulb')}כדאי לדעת</h2>
    <div class="guide">${facts.map(([ic, title, body]) => `<details>
      <summary>${icon(ic)}<span class="grow">${title}</span>${icon('chev', 'chev')}</summary>
      <div class="gbody">${body}</div></details>`).join('')}</div>
    <div class="card gold" style="margin-top:14px"><h3 class="row">${icon('pen')}משהו לא ברור או לא עובד?</h3>
      <p class="note" style="color:var(--text)">כותבים את זה בבקשות לדניאל, והוא יתקן.</p>
      <a class="btn block" href="#/requests" style="margin-top:10px">${icon('pen')}לכתוב בקשה</a></div>`);
  VIEW.onclick = (ev) => {
    const b = ev.target.closest('[data-tour]');
    if (b) Tour.start(b.dataset.tour);
  };
}

/* ================= requests to Daniel ================= */
/* She writes what to fix or improve; the list stays on her phone (settings
   'requests') until she sends it as plain text through the share sheet
   (WhatsApp). Daniel pastes it to Claude. Nothing goes to a server. */
const REQ_TYPES = { bug: 'משהו לא עובד', idea: 'רעיון לשיפור' };
const REQ_WHERE = ['היום', 'הוספה', 'מתכונים', 'התקדמות', 'הגדרות', 'אחר'];
function requestsText(list) {
  const d = new Date();
  const head = `בקשות${CFG.REQ_FROM ? ' ' + CFG.REQ_FROM : ''} לצלחת (גרסה ${CFG.VERSION}, ${fmtDateShort(C.ymd(d))}.${d.getFullYear()})`;
  return head + '\n\n' + list.map((r, i) => `${i + 1}. ${REQ_TYPES[r.type] || ''}${r.where ? ' · מסך ' + r.where : ''} · ${fmtDateShort(C.ymd(new Date(r.createdAt)))}\n${r.text}`).join('\n\n');
}
async function viewRequests() {
  setTitle('בקשות לדניאל');
  const st = { type: 'bug', where: '' };
  const load = async () => (await DB.loadSettings()).requests || [];
  const store = (items) => DB.saveSetting('requests', items);
  let list = await load();
  const draw = () => {
    const waiting = list.filter((r) => !r.sentAt);
    const sorted = [...list].sort((a, b) => b.createdAt - a.createdAt);
    setView(`
      <div class="card"><h3>מה לתקן או לשפר?</h3>
        <p class="note" style="margin-bottom:10px">כותבים במילים שלך, כמו בהודעה. אפשר לרשום כמה בקשות ולשלוח לדניאל כשרוצים.</p>
        <div class="seg">${Object.entries(REQ_TYPES).map(([k, v]) => `<button class="${st.type === k ? 'on' : ''}" data-act="type" data-v="${k}">${v}</button>`).join('')}</div>
        <div class="bold small" style="margin:14px 2px 6px">באיזה מסך? (לא חובה)</div>
        <div class="chips wrap">${REQ_WHERE.map((w) => `<button class="chip ${st.where === w ? 'on' : ''}" data-act="where" data-v="${w}">${w}</button>`).join('')}</div>
        <label class="field" style="margin-top:14px"><span>${st.type === 'bug' ? 'מה קרה?' : 'מה היה עוזר לך?'}</span>
          <textarea id="rtext" rows="4" placeholder="${st.type === 'bug' ? 'למשל: לחצתי על חביתה והכמות לא השתנתה' : 'למשל: הייתי רוצה לראות כמה חלבון יש בכל ארוחה'}"></textarea></label>
        <div class="row">
          ${speechSupported() ? `<button class="btn ghost" data-act="mic" style="padding:0 16px">${icon('mic')}להגיד</button>` : ''}
          <button class="btn grow" data-act="add">${icon('check')}לשמור בקשה</button>
        </div></div>

      ${list.length ? `<h2 class="section">${icon('list')}הבקשות שלי</h2>
        ${sorted.map((r) => `<div class="card req">
          <div class="row" style="gap:8px; flex-wrap:wrap">
            <span class="pill ${r.type === 'bug' ? 'warn' : 'good'}">${REQ_TYPES[r.type]}</span>
            ${r.where ? `<span class="faint small">מסך ${esc(r.where)}</span>` : ''}
            <span class="grow"></span>
            <button class="iconbtn" data-act="drop" data-id="${r.id}" aria-label="מחיקה">${icon('trash')}</button>
          </div>
          <p class="rtext">${esc(r.text)}</p>
          <div class="faint small">${r.sentAt ? `נשלח לדניאל ב-${fmtDateShort(C.ymd(new Date(r.sentAt)))}` : 'עוד לא נשלח'}</div>
        </div>`).join('')}
        ${waiting.length
          ? `<button class="btn block" data-act="send">${icon('share')}לשלוח לדניאל${waiting.length > 1 ? ` ${waiting.length} בקשות` : ''}</button>`
          : `<p class="note center">כל הבקשות נשלחו. דניאל יעדכן כשזה מתוקן.</p>
             <div class="center"><button class="linkbtn" data-act="resend">לשלוח שוב את כולן</button></div>`}` : ''}`);
  };
  const share = async (items) => {
    const text = requestsText(items);
    try {
      if (navigator.share) await navigator.share({ text });
      else window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank');
    } catch (e) {
      if (e && e.name === 'AbortError') return false;
      try { await navigator.clipboard.writeText(text); toast('הועתק. אפשר להדביק בוואטסאפ לדניאל'); } catch (_) { toast('לא הצלחתי לשתף'); return false; }
    }
    return true;
  };
  VIEW.onclick = async (ev) => {
    const b = ev.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    const typed = () => ($('#rtext') ? $('#rtext').value : '');
    if (act === 'type' || act === 'where') {
      const text = typed();
      if (act === 'type') st.type = b.dataset.v; else st.where = st.where === b.dataset.v ? '' : b.dataset.v;
      draw(); $('#rtext').value = text;
    } else if (act === 'mic') {
      dictate((txt) => { const t = $('#rtext'); t.value = (t.value ? t.value.trim() + ' ' : '') + txt; }, b);
    } else if (act === 'add') {
      const text = typed().trim();
      if (!text) { toast('כתבי מה לתקן או לשפר'); $('#rtext').focus(); return; }
      list = [...(await load()), { id: uid('r'), type: st.type, where: st.where, text: text.slice(0, 2000), createdAt: Date.now(), sentAt: null }];
      await store(list);
      st.where = '';
      vibrate(); toast('נשמר. אפשר להוסיף עוד או לשלוח');
      draw();
    } else if (act === 'drop') {
      const gone = list.find((r) => r.id === b.dataset.id);
      list = list.filter((r) => r.id !== b.dataset.id);
      await store(list); draw();
      toast('הבקשה ירדה מהרשימה', { label: 'ביטול', fn: async () => { list = [...(await load()), gone]; await store(list); draw(); } });
    } else if (act === 'send' || act === 'resend') {
      const items = act === 'send' ? list.filter((r) => !r.sentAt) : list;
      if (!items.length) return;
      if (!(await share([...items].sort((x, y) => x.createdAt - y.createdAt)))) return;
      const now = Date.now(), ids = new Set(items.map((r) => r.id));
      list = list.map((r) => (ids.has(r.id) ? { ...r, sentAt: now } : r));
      await store(list); draw();
    }
  };
  draw();
}

async function viewSettings() {
  setTitle('הגדרות');
  const p = APP.profile;
  const weights = await DB.all('weights');
  const t = today();
  const kg = C.kgNow(p, weights, t);
  const bmr = C.bmr({ kg, cm: p.heightCm, age: C.ageOn(p.birthYear, t) });
  const tdee = C.currentTdee(p, kg, t);
  const target = C.targetFor(p, kg, t);
  const aiAvail = !!(window.AI && AI.enabled());
  const pushAvail = !!(window.Cloud && Cloud.enabled() && Cloud.pushSupported());
  // For Daniel: did Gemini actually write the last notes, and if not, why
  const closes = (await DB.all('days')).filter((d) => d.closed && d.coachSrc).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 7);
  const aiNotes = closes.filter((d) => d.coachSrc === 'ai').length;
  const WHY = { quota: 'נגמרה המכסה היומית של Google', busy: 'השרת של Google היה עמוס', timeout: 'התשובה לקחה יותר מדי זמן',
    offline: 'לא היה אינטרנט', off: 'העזרה החכמה כבויה', notready: 'השרת לא אישר שיש מפתח', none: 'אין שרת', network: 'בעיית רשת' };
  const whyCode = (closes.find((d) => d.coachSrc !== 'ai') || {}).coachWhy;
  const lastWhy = whyCode && (WHY[whyCode] || (whyCode.startsWith('rejected') ? 'התשובה נפסלה בבדיקה' : whyCode));
  const noteLine = closes.length ? `<div class="faint" id="coachstat" style="margin:-2px 0 8px 34px">מתוך ${closes.length} הסגירות האחרונות, ${aiNotes === closes.length ? 'כולן נכתבו' : aiNotes + ' נכתבו'} בעזרה החכמה${aiNotes < closes.length && lastWhy ? `. בפעם האחרונה שלא: ${esc(lastWhy)}` : ''}.</div>` : '';
  setView(`
    <div class="card gold"><h3>היעד שלך</h3>
      <div class="kv"><span>הגוף שורף במנוחה</span><b class="n">${fmt(bmr)}</b></div>
      <div class="kv"><span>ביום רגיל ${p.tdeeActual ? '(לפי הכיול)' : ''}</span><b class="n">${fmt(tdee)}</b></div>
      <div class="kv"><span>יעד יומי</span><b class="dnum big">${fmt(target)}</b></div>
      <div class="kv"><span>קצב צפוי</span><b>בערך <span class="n">${fmt1(C.expectedWeeklyLoss(C.effectiveDeficit(p, kg, t)))}</span> ק״ג בשבוע</b></div>
      <div class="kv"><span>חלבון ביום</span><b><span class="n">${C.proteinTarget(p, kg)}</span> גרם</b></div>
      <p class="note" style="margin-top:8px">החישוב לפי גיל, גובה ומשקל, בלי ספורט. אחרי שלושה שבועות של רישום, האפליקציה בודקת מה קורה בפועל ומציעה לתקן.${target === C.FLOOR ? ' לא יורדים מתחת ל-1,200 ביום.' : ''}</p></div>

    <div class="card"><h3>קצב</h3>
      ${paceSeg(p.deficit, 'deficit')}
      ${C.isTeen() ? '' : `<label class="field" style="margin-top:12px"><span>יעד ידני (לא חובה)</span>
        <input class="num" id="sover" inputmode="numeric" value="${p.targetOverride || ''}" placeholder="${fmt(target)}">
        <small>למשל אם דיאטנית נתנה מספר. ריק = חישוב אוטומטי.</small></label>`}
      ${p.tdeeActual ? `<button class="linkbtn" data-act="uncal">לבטל את הכיול ולחזור לנוסחה</button>` : ''}</div>

    <div class="card"><h3>פרטים</h3>
      <div class="grid2">
        <label class="field"><span>שנת לידה</span><input class="num" id="sby" inputmode="numeric" value="${p.birthYear}"></label>
        <label class="field"><span>גובה (ס״מ)</span><input class="num" id="sh" inputmode="numeric" value="${p.heightCm}"></label>
      </div>
      <div class="faint">משקל התחלה: <span class="n">${fmt1(p.startWeight)}</span> ק״ג, ${fmtDateShort(p.startDate)}</div>
      <label class="field" style="margin-top:12px"><span>יום המדידה השבועי</span>
        <select id="smd">${DAY_FULL.map((d, i) => `<option value="${i}" ${i === (p.measureDay ?? 0) ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
      <div class="bold" style="margin-bottom:6px">גודל טקסט</div>
      <div class="seg">${[['m', 'רגיל'], ['l', 'גדול'], ['xl', 'ענק']].map(([v, l]) => `<button class="${(p.textSize || 'm') === v ? 'on' : ''}" data-act="text" data-v="${v}">${l}</button>`).join('')}</div></div>

    ${aiAvail || pushAvail ? `<div class="card"><h3>תוספות</h3>
      ${aiAvail ? `<label class="row" style="min-height:52px"><input type="checkbox" id="sai" ${APP.ui.aiEnabled !== false ? 'checked' : ''} style="width:24px;height:24px"><span class="grow"><b>עזרה חכמה</b><br><span class="faint">צילום צלחת, קריאת תוויות והבנת טקסט. התמונות והטקסט נשלחים ל-Google לעיבוד.</span></span></label>${noteLine}` : ''}
      ${pushAvail ? `<label class="row" style="min-height:52px"><input type="checkbox" id="spush" ${APP.ui.pushEnabled ? 'checked' : ''} style="width:24px;height:24px"><span class="grow"><b>תזכורות</b><br><span class="faint">בערב, רק אם עוד לא רשמת ארוחת ערב. ובבוקר של יום המדידה.</span></span></label>` : ''}
    </div>` : ''}
    <div class="card"><h3>מאכלים שלא להציע</h3>
      <p class="note">אפשר לרשום כאן הכול, גם מה שברשימה. הרשימה משפיעה רק על ההצעות של האפליקציה: מה שכתוב כאן לא יוצע לך אף פעם כרעיון.</p>
      <label class="field" style="margin-top:10px"><span>הרשימה</span>
        <textarea id="savoid" placeholder="${C.isTeen() ? 'למשל: פטריות, דג' : 'למשל: גבינה, יין, נקניק'}">${esc((p.avoid || C.avoidDefault()).join(', '))}</textarea>
        <small>מופרדים בפסיק. ריק = הרשימה הרגילה.</small></label>
      <button class="btn ghost block" data-act="avoidreset" style="margin-top:8px">לחזור לרשימה הרגילה</button></div>

    <a class="linkrow" href="#/backup">${icon('cloud')}גיבוי ושחזור${icon('chev', 'chev')}</a>
  `);
  const saved = () => { toast('נשמר'); rerender(); };
  VIEW.onclick = async (ev) => {
    const b = ev.target.closest('[data-act]'); if (!b) return;
    if (b.dataset.act === 'deficit') { await saveProfile({ deficit: +b.dataset.v }); saved(); }
    else if (b.dataset.act === 'text') { await saveProfile({ textSize: b.dataset.v }); applyTextSize(); saved(); }
    else if (b.dataset.act === 'uncal') { await saveProfile({ tdeeActual: null }); saved(); }
    else if (b.dataset.act === 'avoidreset') { await saveProfile({ avoid: null }); saved(); }
  };
  VIEW.onchange = async (ev) => {
    const el = ev.target;
    if (el.id === 'sover') { const v = num(el.value); await saveProfile({ targetOverride: v && v >= 800 ? Math.round(v) : null }); saved(); }
    else if (el.id === 'sby') { const v = num(el.value); if (v > 1920 && v < new Date().getFullYear() - 15) { await saveProfile({ birthYear: v }); saved(); } else toast('שנה לא נכונה'); }
    else if (el.id === 'sh') { const v = num(el.value); if (v > 120 && v < 220) { await saveProfile({ heightCm: v }); saved(); } else toast('גובה לא נכון'); }
    else if (el.id === 'smd') { await saveProfile({ measureDay: +el.value }); saved(); }
    else if (el.id === 'savoid') {
      const list = el.value.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
      await saveProfile({ avoid: list.length ? list : null }); saved();
    }
    else if (el.id === 'sai') { await saveUi({ aiEnabled: el.checked }); toast(el.checked ? 'עזרה חכמה פועלת' : 'עזרה חכמה כבויה'); }
    else if (el.id === 'spush') {
      try {
        if (el.checked) { await Cloud.subscribe(); await saveUi({ pushEnabled: true }); toast('תזכורות פועלות'); }
        else { await Cloud.unsubscribe(); await saveUi({ pushEnabled: false }); toast('תזכורות כבויות'); }
      } catch (e) { el.checked = !el.checked; toast(e.message || 'לא הצלחתי להפעיל תזכורות'); }
    }
  };
}

async function viewBackup() {
  setTitle('גיבוי ושחזור');
  const cloudOn = !!(window.Cloud && Cloud.enabled());
  const onboarded = !!APP.ui.onboarded;
  setView(`
    ${!onboarded ? `<p class="note" style="margin:0 4px 12px">כבר השתמשת בצלחת בטלפון אחר? אפשר להחזיר את כל הנתונים.</p>` : ''}
    ${cloudOn && onboarded ? `<div class="card"><h3 class="row">${icon('cloud')}גיבוי אוטומטי</h3>
      <p class="note">הנתונים מגובים בענן פעם ביום ובכל פעם שסוגרים יום. הגיבוי מוצפן, ורק קוד השחזור פותח אותו.</p>
      <div class="kv"><span>גיבוי אחרון</span><b>${APP.ui.lastCloudBackupAt ? relDay(C.ymd(new Date(APP.ui.lastCloudBackupAt))) : 'עוד לא'}</b></div>
      <button class="btn block ghost" data-act="cloudnow" style="margin-top:8px">${icon('upload')}לגבות עכשיו</button>
      <button class="btn block ghost" data-act="code" style="margin-top:8px">${icon('share')}קוד השחזור</button>
      <p class="faint" style="margin-top:6px">את הקוד כדאי לשלוח לדניאל. בלעדיו אי אפשר לשחזר טלפון חדש.</p></div>` : ''}
    ${cloudOn ? `<div class="card"><h3>שחזור מקוד</h3>
      <label class="field"><span>קוד השחזור</span><input id="rcode" dir="ltr" autocomplete="off" placeholder="XXXX-XXXX-…"></label>
      <button class="btn block" data-act="restorecode">להחזיר את הנתונים</button></div>` : ''}
    <div class="card"><h3 class="row">${icon('share')}קובץ גיבוי</h3>
      ${onboarded ? `<p class="note">קובץ עם כל הנתונים. אפשר לשלוח בוואטסאפ ולשמור.</p>
        <button class="btn block" data-act="export">${icon('share')}לשלוח קובץ גיבוי</button>
        ${APP.ui.lastBackupAt ? `<p class="faint center" style="margin-top:6px">קובץ אחרון: ${relDay(C.ymd(new Date(APP.ui.lastBackupAt)))}</p>` : ''}
        <div class="divider"></div>` : ''}
      <p class="note">להחזיר נתונים מקובץ גיבוי. זה מחליף את כל מה שיש כרגע בטלפון.</p>
      <button class="btn block ghost" data-act="import">${icon('upload')}לבחור קובץ גיבוי</button></div>
    ${!onboarded ? `<a class="btn block soft" href="#/setup">חזרה להתחלה</a>` : ''}
  `);
  VIEW.onclick = async (ev) => {
    const b = ev.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act;
    if (act === 'export') exportBackup();
    else if (act === 'import') importBackupFile();
    else if (act === 'cloudnow') { try { await Cloud.backup(true); toast('גובה'); rerender(); } catch (e) { toast('הגיבוי נכשל. אולי אין אינטרנט'); } }
    else if (act === 'code') showRecoveryCode();
    else if (act === 'restorecode') {
      const code = $('#rcode').value.trim();
      if (!code) { toast('הדביקי את הקוד'); return; }
      try {
        const data = await Cloud.fetchBackup(code);
        confirmImport(data, async () => { await Cloud.adoptCode(code); });
      } catch (e) { toast(e.message || 'לא הצלחתי לשחזר'); }
    }
  };
}
async function exportBackup() {
  const data = await DB.exportAll();
  const json = JSON.stringify(data);
  const name = `tzalahat-backup-${today()}.json`;
  const file = new File([json], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'גיבוי צלחת' });
      await saveUi({ lastBackupAt: Date.now() }); toast('הגיבוי נשלח'); rerender(); return;
    } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  await saveUi({ lastBackupAt: Date.now() }); toast('הקובץ נשמר בהורדות'); rerender();
}
function importBackupFile() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = '.json,application/json';
  inp.onchange = async () => {
    const f = inp.files && inp.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!DB.validateBackup(data)) throw new Error('זה לא קובץ גיבוי של צלחת');
      confirmImport(data);
    } catch (e) { toast(e.message.startsWith('זה') ? e.message : 'הקובץ לא נקרא'); }
  };
  inp.click();
}
function confirmImport(data, after) {
  const n = (data.entries || []).length;
  const body = openModal(`<h3>להחזיר את הנתונים?</h3>
    <p class="note">בגיבוי יש <b class="n">${fmt(n)}</b> רישומים ו-<b class="n">${fmt((data.foods || []).length)}</b> מאכלים, מ-${data.exportedAt ? fmtDateShort(C.ymd(new Date(data.exportedAt))) : 'תאריך לא ידוע'}.
    כל מה שיש כרגע בטלפון יוחלף.</p>
    <button class="btn block" data-x="yes">${icon('check')}כן, להחזיר</button>
    <button class="btn block ghost" data-x="no" style="margin-top:8px">ביטול</button>`);
  body.onclick = async (ev) => {
    const x = ev.target.closest('[data-x]'); if (!x) return;
    if (x.dataset.x === 'no') { closeModal(); return; }
    await DB.importAll(data);
    if (after) await after();
    sessionStorage.setItem('mf.restored', '1');
    location.hash = '#/';
    location.reload();
  };
}
async function showRecoveryCode() {
  const code = await Cloud.recoveryCode();
  const body = openModal(`<h3>קוד השחזור</h3>
    <p class="note">עם הקוד הזה אפשר להחזיר את כל הנתונים לטלפון חדש. כדאי לשלוח אותו לדניאל ולא לפרסם.</p>
    <div class="card flat" dir="ltr" style="font-family:monospace;font-size:1rem;word-break:break-all;text-align:center;user-select:all">${esc(code)}</div>
    <button class="btn block" data-x="share">${icon('share')}לשלוח</button>`);
  body.onclick = async (ev) => {
    if (!ev.target.closest('[data-x]')) return;
    try {
      if (navigator.share) await navigator.share({ text: 'קוד השחזור של צלחת:\n' + code });
      else { await navigator.clipboard.writeText(code); toast('הועתק'); }
    } catch (_) {}
  };
}

/* ================= setup wizard ================= */
async function viewSetup(parts, params) {
  const step = Math.min(3, Math.max(1, +params.step || 1));
  let d = {};
  try { d = JSON.parse(sessionStorage.getItem('mf.setup') || '{}'); } catch (_) {}
  const keep = () => sessionStorage.setItem('mf.setup', JSON.stringify(d));
  setTitle('צלחת');
  const dots = `<div class="steps">${[1, 2, 3].map((i) => `<span class="${i <= step ? 'on' : ''}"></span>`).join('')}</div>`;
  if (APP.ui.onboarded) { location.replace('#/'); return; }

  if (step === 1) {
    setView(`${dots}
      <div class="center" style="color:var(--good);margin:8px 0">${icon('leaf', 'lg')}</div>
      <h2 class="center" style="margin:0 0 6px;font-weight:900">שלום, זו צלחת</h2>
      <p class="note center" style="margin:0 10px 18px">כמה פרטים כדי לחשב יעד אישי. זה נשאר רק בטלפון שלך.</p>
      <div class="card">
        <div class="grid2">
          <label class="field"><span>שנת לידה</span><input class="num" id="by" inputmode="numeric" value="${esc(d.birthYear || '')}" placeholder="${C.isTeen() ? 2010 : 1965}"></label>
          <label class="field"><span>גובה (ס״מ)</span><input class="num" id="h" inputmode="numeric" value="${esc(d.heightCm || '')}" placeholder="162"></label>
          <label class="field"><span>משקל היום (ק״ג)</span><input class="num" id="w" inputmode="decimal" value="${esc(d.kg || '')}"></label>
          <label class="field"><span>מותניים (ס״מ)</span><input class="num" id="wa" inputmode="decimal" value="${esc(d.waist || '')}"><small>לא חובה. בגובה הטבור</small></label>
        </div>
        <button class="btn block" data-act="next">להמשיך</button>
      </div>
      <div class="center"><a class="linkbtn" href="#/backup">${icon('upload', 'sm')}יש לי כבר גיבוי</a></div>`);
    VIEW.onclick = (ev) => {
      if (!ev.target.closest('[data-act="next"]')) return;
      const by = num($('#by').value), h = num($('#h').value), w = num($('#w').value), wa = num($('#wa').value);
      const year = new Date().getFullYear();
      if (!(by > 1920 && by < year - 15)) { toast('שנת לידה לא נכונה'); return; }
      if (!(h > 120 && h < 220)) { toast('גובה בסנטימטרים, למשל 162'); return; }
      if (!(w > 35 && w < 250)) { toast('משקל בקילו, למשל 78.5'); return; }
      if (wa != null && !(wa > 50 && wa < 200)) { toast('היקף בסנטימטרים'); return; }
      Object.assign(d, { birthYear: by, heightCm: h, kg: C.r1(w), waist: wa ? C.r1(wa) : null, deficit: d.deficit || defaultDeficit() });
      keep(); location.hash = '#/setup?step=2';
    };
    return;
  }

  if (!d.kg) { location.replace('#/setup'); return; }
  const prof = { sex: 'f', birthYear: d.birthYear, heightCm: d.heightCm, startWeight: d.kg, startDate: today(), activity: 1.2,
    deficit: d.deficit || defaultDeficit(), targetOverride: null, tdeeActual: null, proteinPerKg: 1.2, proteinPerMeal: 25,
    measureDay: new Date().getDay(), textSize: 'm' };

  if (step === 2) {
    const bmr = C.bmr({ kg: d.kg, cm: d.heightCm, age: C.ageOn(d.birthYear, today()) });
    const tdee = C.tdeeFormula(prof, d.kg, today());
    const target = C.targetFor(prof, d.kg, today());
    setView(`${dots}
      <div class="card gold center">
        <div class="muted bold">היעד היומי שלך</div>
        <div class="dnum" style="font-size:3.6rem;line-height:1.1;color:var(--accent)">${fmt(target)}</div>
        <div class="muted">קלוריות ביום</div></div>
      <div class="card">
        <p class="note" style="color:var(--text)">הגוף שלך שורף בערך <b class="n">${fmt(bmr)}</b> קלוריות במנוחה, ובערך <b class="n">${fmt(tdee)}</b> ביום רגיל בלי ספורט.
        אם אוכלים קצת פחות מזה, הגוף משלים מהשומן. בלי להרעיב ובלי לוותר על שום מאכל.</p>
        <div class="bold" style="margin:12px 0 6px">באיזה קצב?</div>
        ${paceSeg(prof.deficit, 'def')}
        <p class="note" style="margin-top:8px">בערך <b class="n">${fmt1(C.expectedWeeklyLoss(C.effectiveDeficit(prof, d.kg, today())))}</b> ק״ג בשבוע. ${target === C.FLOOR ? 'היעד לא יורד מתחת ל-1,200 ביום, גם אם החישוב נותן פחות.' : ''}</p>
        <p class="note">אחרי שלושה שבועות האפליקציה בודקת מה קורה בפועל ומתאימה את היעד לגוף שלך.</p>
      </div>
      <button class="btn block" data-act="next">להמשיך</button>`);
    VIEW.onclick = (ev) => {
      const b = ev.target.closest('[data-act]'); if (!b) return;
      if (b.dataset.act === 'def') { d.deficit = +b.dataset.v; keep(); rerender(); }
      else if (b.dataset.act === 'next') location.hash = '#/setup?step=3';
    };
    return;
  }

  /* step 3: seed kit */
  let seed = null;
  try { const r = await fetch('seed.json?v=' + CFG.VERSION); if (r.ok) seed = await r.json(); } catch (_) {}
  const foods = (seed && seed.foods) || [];
  const recipes = (seed && seed.recipes) || [];
  setView(`${dots}
    ${foods.length ? `<div class="card"><h3>המאכלים הקבועים שלך</h3>
      <p class="note">דניאל הכין רשימה של מה שאת אוכלת בדרך כלל. אפשר להוריד סימון ממה שלא מתאים, ולהוסיף עוד בכל זמן.</p>
      <div style="margin-top:8px">${foods.map((f, i) => `<label class="confirmrow" style="cursor:pointer"><input type="checkbox" data-f="${i}" checked style="width:24px;height:24px;flex:none">
        ${dot(f.per100.k, f.liquid)}<div class="nm"><div class="t">${esc(f.name)}</div><div class="s">${f.lastPortion ? esc(f.lastPortion.name) : fmt(f.lastGrams || 100) + ' גרם'} · ${fmt(C.nutrition(f.per100, seedGrams(f)).k)} קלוריות</div></div></label>`).join('')}
      ${recipes.map((r, i) => `<label class="confirmrow" style="cursor:pointer"><input type="checkbox" data-r="${i}" checked style="width:24px;height:24px;flex:none">
        ${icon('book', 'sm')}<div class="nm"><div class="t">${esc(r.name)}</div><div class="s">מתכון · ${r.ingredients.length} רכיבים</div></div></label>`).join('')}</div></div>`
      : `<div class="card"><h3>כמעט סיימנו</h3><p class="note">כל מאכל שתרשמי יישמר, ובפעם הבאה יופיע ללחיצה אחת. אחרי יומיים-שלושה הרישום לוקח שניות.</p></div>`}
    <div class="card flat"><p class="note">שלושה דברים קטנים שעוזרים הכי הרבה: לרשום גם כשאוכלים יותר, לשקול בבוקר כשאפשר, ולמדוד מותניים פעם בשבוע.</p></div>
    <button class="btn block" data-act="finish">${icon('check')}להתחיל</button>`);
  VIEW.onclick = async (ev) => {
    if (!ev.target.closest('[data-act="finish"]')) return;
    const pickF = [...VIEW.querySelectorAll('input[data-f]')].filter((x) => x.checked).map((x) => foods[+x.dataset.f]);
    const pickR = [...VIEW.querySelectorAll('input[data-r]')].filter((x) => x.checked).map((x) => recipes[+x.dataset.r]);
    await DB.saveSetting('profile', prof);
    APP.profile = prof;
    await DB.put('weights', { date: today(), kg: d.kg });
    if (d.waist) await DB.put('measurements', { date: today(), waistCm: d.waist });
    await importSeed(pickF, pickR, (seed && seed.meals) || []);
    await saveUi({ onboarded: true, seeded: !!(pickF.length || pickR.length), milestonesSeen: [], aiEnabled: true });
    sessionStorage.removeItem('mf.setup');
    applyTextSize();
    location.hash = '#/';
    // connect to her server now, not only on the next app open
    if (window.Cloud && Cloud.enabled()) Cloud.onBoot().catch(() => {});
  };
}
/* The pace buttons: her mother's 250 / 500, the sister's gentle 200 / 300 (config.js). */
function defaultDeficit() { return CFG.DEFICIT_DEFAULT || 500; }
function paceSeg(cur, act) {
  const opts = CFG.DEFICITS || [[250, 'רגוע'], [500, 'מהיר יותר']];
  const on = cur || defaultDeficit();
  return `<div class="seg">${opts.map(([v, l]) => `<button class="${on === v ? 'on' : ''}" data-act="${act}" data-v="${v}">${l}</button>`).join('')}</div>`;
}
function seedGrams(f) { return f.lastPortion ? f.lastPortion.grams * (f.lastPortion.count || 1) : (f.lastGrams || 100); }
async function importSeed(foods, recipes, meals) {
  const byName = new Map();
  for (const s of foods) {
    const slotCounts = { breakfast: 0, lunch: 0, dinner: 0, snack: 0 };
    for (const sl of s.slots || []) if (sl in slotCounts) slotCounts[sl] = 1;
    const f = newFood({ name: s.name, per100: s.per100, portions: s.portions || [], liquid: !!s.liquid, mohCode: s.mohCode || null,
      source: 'seed', lastGrams: s.lastGrams || null, lastPortion: s.lastPortion || null, slotCounts,
      useCount: (s.slots || []).length ? 1 : 0 });
    await putFood(f);
    byName.set(s.name, f);
  }
  for (const r of recipes) {
    const rn = C.recipeNutrition(r.ingredients, r.cookedWeight);
    const rid = uid('r');
    const portion = r.portion && r.portion.grams ? { name: r.portion.name || 'מנה', grams: r.portion.grams } : null;
    const recipe = { id: rid, name: r.name, ingredients: r.ingredients, cookedWeight: r.cookedWeight || null, portion, per100: rn.per100, updatedAt: Date.now() };
    await DB.put('recipes', recipe);
    APP.recipes.push(recipe);
    const slotCounts = { breakfast: 0, lunch: 0, dinner: 0, snack: 0 };
    for (const sl of r.slots || []) if (sl in slotCounts) slotCounts[sl] = 1;
    const f = newFood({ name: r.name, per100: rn.per100, portions: portion ? [portion] : [], source: 'recipe', recipeId: rid,
      lastPortion: portion ? { ...portion, count: 1 } : null, slotCounts, useCount: (r.slots || []).length ? 1 : 0 });
    await putFood(f);
    byName.set(r.name, f);
  }
  for (const m of meals) {
    const items = m.items.map((x) => { const f = byName.get(x.name); return f ? { foodId: f.id, name: f.name, grams: x.grams, portion: x.portion || null } : null; }).filter(Boolean);
    if (items.length) {
      const meal = { id: uid('m'), name: m.name, items, useCount: 0, lastUsed: 0 };
      await DB.put('meals', meal); APP.meals.push(meal);
    }
  }
}
