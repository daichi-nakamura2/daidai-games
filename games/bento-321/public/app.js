/* -------------------------------------------------------------------------
 * 3:2:1 お弁当箱ゲーム — 画面側
 *   進行はすべてサーバー。ここは state を描いて、入力を送るだけ。
 *   協力モード(coop)とチーム対戦(battle)の両方をここで描く。
 * ---------------------------------------------------------------------- */

const socket = io('/games/bento-321'); // ← ネームスペース必須

const NAME_KEY = 'bento-321:name';
const SESSION_KEY = 'bento-321:session'; // つなぎ直し用（部屋コードと合言葉）
const ATTRS = ['fiber', 'carb', 'protein'];
const MARK = { fiber: '🥦', carb: '🍚', protein: '🍗' };
const ANAME = { fiber: '食物繊維', carb: '炭水化物', protein: 'たんぱく質' };
const CNAME = { red: '赤', yellow: '黄', green: '緑', white: '白', brown: '茶', black: '黒' };
const JUNK = { fried: '揚げ物', sweet: '甘いもの', oily: '油多め' };
// 6マスのどこに何を入れる想定か（見た目用：左3マス=食物繊維、右上2=炭水化物、右下1=たんぱく質）
const SLOT_ATTR = ['fiber', 'fiber', 'fiber', 'carb', 'carb', 'protein'];

let selfId = null;
let state = null;
let selected = null;
let snackMode = false; // つまみ食いの的をえらんでいるところ
let lastActionAt = 0;

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
const sizeOf = (c) => c.size || 1;
const shownAttr = (c) => c.decl || c.attr;
const battle = () => state && state.mode === 'battle';

/* ---------------- 開始画面 ---------------- */

$('name-input').value = localStorage.getItem(NAME_KEY) || '';
function currentName() {
  const v = $('name-input').value.trim();
  if (v) localStorage.setItem(NAME_KEY, v);
  return v;
}
$('btn-create').onclick = () => socket.emit('createRoom', { name: currentName() });
$('btn-join').onclick = () => {
  const code = $('code-input').value.trim().toUpperCase();
  if (code.length !== 4) return toast('部屋コードは4文字です。');
  socket.emit('joinRoom', { code, name: currentName() });
};
$('code-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btn-join').click(); });
$('btn-start').onclick = () => socket.emit('startGame');
$('btn-leave').onclick = () => { socket.emit('leaveRoom'); sessionStorage.removeItem(SESSION_KEY); state = null; showScreen('screen-start'); };
$('btn-again').onclick = () => socket.emit('playAgain');
$('btn-next').onclick = () => socket.emit('next');
$('btn-check-done').onclick = () => socket.emit('act', { type: 'checkDone' });
document.querySelectorAll('#mode-pick button').forEach((b) => {
  b.onclick = () => socket.emit('setMode', { mode: b.dataset.mode });
});

function act(payload) {
  socket.emit('act', payload);
  selected = null;
  snackMode = false;
}
$('btn-place').onclick = () => { if (selected) act({ type: 'place', cardId: selected }); };
document.querySelectorAll('#decl-row button').forEach((b) => {
  b.onclick = () => { if (selected) act({ type: 'place', cardId: selected, decl: b.dataset.decl }); };
});
$('btn-swap').onclick = () => { if (selected) act({ type: 'swap', cardId: selected }); };
$('btn-use').onclick = () => {
  const card = selectedCard();
  if (!card || !card.special) return;
  if (card.special === 'snack') {
    if (!myBento().cards.length) return toast('お弁当箱がまだ空っぽです。');
    snackMode = !snackMode;
    renderGame();
    return;
  }
  act({ type: 'special', cardId: card.id });
};

/* ---------------- 通信 ---------------- */

socket.on('joined', (d) => {
  selfId = d.selfId;
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code: d.code, key: d.key }));
});
socket.on('errorMsg', (m) => toast(m));
socket.on('state', (s) => { state = s; render(); });
socket.on('disconnect', () => toast('通信が切れました。つなぎ直しています…'));
// つながるたびに（最初の読み込み・再読み込み・電波が戻ったとき）、前の席があれば戻る
socket.on('connect', () => {
  const saved = sessionStorage.getItem(SESSION_KEY);
  if (saved) socket.emit('rejoin', JSON.parse(saved));
});
socket.on('rejoinFailed', () => {
  sessionStorage.removeItem(SESSION_KEY);
  if (state) toast('部屋がなくなっていました。もう一度つくるか参加してください。');
  state = null;
  showScreen('screen-start');
});

let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 3400);
}

/* ---------------- 小さな道具 ---------------- */

function showScreen(id) {
  ['screen-start', 'screen-lobby', 'screen-game', 'screen-end'].forEach((s) => {
    $(s).classList.toggle('hidden', s !== id);
  });
}
function isHost() { return state && state.hostId === selfId; }
function player(id) { return state.players.find((q) => q.id === id); }
function nameOf(id) { const p = player(id); return p ? p.name : ''; }
function teamName(t) { return `${state.teamInfo[t].emoji}${state.teamInfo[t].name}`; }
function selectedCard() { return state && state.hand ? state.hand.find((c) => c.id === selected) : null; }
function myTeam() { return state.teams[battle() ? state.myTeam : 0]; }
function oppTeam() { return battle() ? state.teams[1 - state.myTeam] : null; }
function myBento() { return myTeam().bento; }

function render() {
  if (!state) return showScreen('screen-start');
  if (state.phase === 'lobby') return renderLobby();
  if (state.phase === 'ended') return renderEnd();
  renderGame();
}

/* ---------------- ロビー ---------------- */

function renderLobby() {
  showScreen('screen-lobby');
  $('lobby-code').textContent = state.code;
  const isB = battle();
  const max = isB ? 6 : 3;
  $('lobby-hint').textContent = `このコードを伝えると、あと${Math.max(0, max - state.players.length)}人まで参加できます。足りない人数はCPUが入ります。`;
  document.querySelectorAll('#mode-pick button').forEach((b) => {
    b.classList.toggle('on', b.dataset.mode === state.mode);
    b.disabled = !isHost();
  });
  document.querySelector('.battle-rules').classList.toggle('hidden', !isB);

  const box = $('lobby-teams');
  box.innerHTML = '';
  const teams = isB ? [0, 1] : [0];
  for (const t of teams) {
    const col = el('div', `lobby-team t${t}`);
    if (isB) col.appendChild(el('h3', '', teamName(t)));
    const ul = el('ul', 'lobby-players');
    const members = state.players.filter((p) => (isB ? p.team === t : true));
    for (let i = 0; i < 3; i++) {
      const p = members[i];
      const li = el('li', p ? (p.id === selfId ? 'me' : '') : 'empty');
      li.textContent = p
        ? `${p.isCpu ? '🤖' : '🙂'} ${p.name}${p.id === state.hostId ? '（ホスト）' : ''}${p.id === selfId ? '＝あなた' : ''}`
        : '空き（CPUが入ります）';
      ul.appendChild(li);
    }
    col.appendChild(ul);
    const me = player(selfId);
    if (isB && me && me.team !== t && members.length < 3) {
      const btn = el('button', 'ghost-btn', 'このチームに移る');
      btn.onclick = () => socket.emit('switchTeam');
      col.appendChild(btn);
    }
    box.appendChild(col);
  }
  $('btn-start').classList.toggle('hidden', !isHost());
  $('lobby-wait').classList.toggle('hidden', isHost());
}

/* ---------------- カードとお弁当箱 ---------------- */

function yumText(n) { return '😋'.repeat(n || 0); }

function foodCard(card, opts = {}) {
  if (card.special) {
    const d = el('div', `food special${opts.small ? ' small' : ''}`);
    d.appendChild(el('div', 'f-attr', '✨ 特別カード'));
    d.appendChild(el('div', 'f-emoji', card.emoji));
    d.appendChild(el('div', 'f-name', card.name));
    d.appendChild(el('div', 'f-text', card.text));
    return d;
  }
  // 対戦中の手札は属性が隠れている（attr が来ない）
  const attr = opts.attr || card.attr;
  const d = el('div', `food ${attr || 'unknown'}${card.junk ? ' junk' : ''}${opts.small ? ' small' : ''}${sizeOf(card) > 1 ? ' big' : ''}`);
  d.appendChild(el('div', 'f-attr', attr ? `${MARK[attr]} ${ANAME[attr]}${sizeOf(card) > 1 ? '×2' : ''}` : '❓ なにかな？'));
  d.appendChild(el('div', 'f-emoji', card.emoji));
  d.appendChild(el('div', 'f-name', card.name));
  const meta = el('div', 'f-meta');
  meta.appendChild(el('span', `dot c-${card.color}`, ''));
  meta.appendChild(el('span', '', CNAME[card.color]));
  if (card.junk) meta.appendChild(el('span', 'junk-tag', JUNK[card.junk]));
  d.appendChild(meta);
  d.appendChild(el('div', 'f-yum', yumText(card.yum)));
  if (sizeOf(card) > 1) d.appendChild(el('div', 'f-text', '2マス使う'));
  if (card.trivia && !opts.small) d.title = card.trivia;
  return d;
}

/** お弁当箱: 入れた順ではなく、属性ごとに見やすい場所へ並べる。大盛りは2マス */
function layoutBento(cards) {
  const slots = new Array(6).fill(null);
  const rest = [];
  const take = (c, k) => { slots[k] = { card: c, cont: false }; };
  // 大盛りを先に置くと、炭水化物の2マスにきれいに収まる
  for (const c of [...cards].sort((a, z) => sizeOf(z) - sizeOf(a))) {
    if (sizeOf(c) > 1) {
      const pair = [[3, 4], [0, 1], [1, 2], [4, 5]].find(([a, b]) => !slots[a] && !slots[b]);
      if (pair) { take(c, pair[0]); slots[pair[1]] = { card: c, cont: true, span: true }; } else rest.push(c);
      continue;
    }
    const i = SLOT_ATTR.findIndex((a, k) => a === shownAttr(c) && !slots[k]);
    if (i >= 0) take(c, i);
    else rest.push(c);
  }
  for (const c of rest) {
    for (let n = 0; n < sizeOf(c); n++) {
      const i = slots.findIndex((s) => !s);
      if (i >= 0) slots[i] = { card: c, cont: n > 0 };
    }
  }
  return slots;
}

/**
 * opts:
 *   small     小さく描く
 *   onPick    マスを押したとき（つまみ食い・ダウト）
 *   marks     { cardId: 'doubt' | 'hit' | 'miss' | 'escaped' } マスにつける印
 *   showDecl  宣言した属性を札に出す（対戦）
 */
function drawBento(container, cards, opts = {}) {
  container.innerHTML = '';
  const slots = layoutBento(cards);
  slots.forEach((s, i) => {
    if (s && s.cont && s.span) return; // 大盛りの2マスめは、1マスめを縦に伸ばして表す
    const cell = el('div', `cell s${i} want-${SLOT_ATTR[i]}`);
    cell.style.gridColumn = i < 3 ? '1' : '2';
    const spans = s && !s.cont && slots[i + 1] && slots[i + 1].span && slots[i + 1].card === s.card;
    cell.style.gridRow = `${(i % 3) + 1}${spans ? ' / span 2' : ''}`;
    if (s) {
      const c = s.card;
      cell.classList.add('filled');
      if (shownAttr(c) !== SLOT_ATTR[i]) cell.classList.add('wrong');
      if (s.cont) cell.appendChild(el('div', 'placeholder', `${c.emoji}…`));
      else cell.appendChild(foodCard(c, { small: true, attr: opts.showDecl ? c.decl : c.attr }));
      if (opts.showDecl && c.decl && !s.cont) {
        const lie = c.attr && c.decl !== c.attr;
        cell.appendChild(el('span', `decl-badge${lie ? ' lie' : ''}`, lie ? `${MARK[c.decl]}→${MARK[c.attr]}` : MARK[c.decl]));
      }
      const mark = opts.marks && opts.marks[c.id];
      if (mark && !s.cont) {
        cell.classList.add(`mk-${mark}`);
        cell.appendChild(el('span', 'mark', { doubt: '🔍', hit: '🔍⭕', miss: '🔍✕', escaped: '💨' }[mark]));
      }
      if (!opts.small && state.lastAction && state.lastAction.type === 'place' && state.lastAction.card.id === c.id) {
        cell.classList.add('pop');
      }
      if (opts.onPick && !s.cont) {
        cell.classList.add('pickable');
        cell.onclick = () => opts.onPick(c);
      }
    } else {
      cell.appendChild(el('div', 'placeholder', MARK[SLOT_ATTR[i]]));
    }
    container.appendChild(cell);
  });
}

function drawMeter(container, cards) {
  container.innerHTML = '';
  const n = { fiber: 0, carb: 0, protein: 0 };
  cards.forEach((c) => { n[shownAttr(c)] += sizeOf(c); });
  if (battle()) container.appendChild(el('div', 'meter-note', '宣言した属性で数えています'));
  for (const a of ATTRS) {
    const row = el('div', `m-row ${a}`);
    row.appendChild(el('span', 'm-label', `${MARK[a]} ${ANAME[a]}`));
    const pips = el('span', 'pips');
    const t = state.target[a];
    for (let i = 0; i < Math.max(t, n[a]); i++) {
      pips.appendChild(el('span', `pip${i < n[a] ? ' on' : ''}${i >= t ? ' over' : ''}`));
    }
    row.appendChild(pips);
    const status = n[a] === t ? '✓' : n[a] > t ? `+${n[a] - t}` : `あと${t - n[a]}`;
    row.appendChild(el('span', `m-num${n[a] === t ? ' ok' : n[a] > t ? ' ng' : ''}`, status));
    container.appendChild(row);
  }
  const yum = cards.reduce((s, c) => s + (c.yum || 0), 0);
  const row = el('div', 'm-row yum');
  row.appendChild(el('span', 'm-label', '😋 おいしさ'));
  const bar = el('span', 'yum-bar');
  const fill = el('span', 'yum-fill');
  fill.style.width = `${Math.min(100, (yum / 14) * 100)}%`;
  bar.appendChild(fill);
  [8, 10, 12].forEach((v) => {
    const tick = el('span', 'yum-tick');
    tick.style.left = `${(v / 14) * 100}%`;
    bar.appendChild(tick);
  });
  row.appendChild(bar);
  row.appendChild(el('span', `m-num${yum >= 12 ? ' ok' : ''}`, yum >= 12 ? '大満足' : yum >= 10 ? '満足' : `${yum}`));
  container.appendChild(row);
}

/* ---------------- ゲーム画面 ---------------- */

let countdownTimer = null;
function renderGame() {
  showScreen('screen-game');
  const isB = battle();
  const b = myBento();
  const me = player(selfId);
  const myTurn = state.step === 'turn' && state.actorId === selfId;
  if (!myTurn) { selected = null; snackMode = false; }
  if (selected && !selectedCard()) { selected = null; snackMode = false; }
  const card = selectedCard();
  if (!card || card.special !== 'snack') snackMode = false;

  $('bento-no').textContent = `🍱 ${state.bentoNo} / ${state.bentoCount}`;
  $('odai').innerHTML = '';
  $('odai').appendChild(el('b', '', `お題「${state.odai.title}」`));
  $('odai').appendChild(el('span', '', state.odai.text));
  const used = b.cards.reduce((s, c) => s + sizeOf(c), 0);
  $('turns').textContent = b.done ? 'できあがり！' : `のこり ${b.turnsLeft} 手`;
  $('turns').classList.toggle('low', !b.done && b.turnsLeft <= 6 - used && used < 6);

  // 自分のチーム
  $('my-team-label').classList.toggle('hidden', !isB);
  if (isB) {
    $('my-team-label').textContent = `あなたは ${teamName(state.myTeam)}　（合計 ${myTeam().total}点 / 相手 ${oppTeam().total}点）`;
    $('my-team-label').className = `my-team-label t${state.myTeam}`;
  }
  const team = $('team');
  team.innerHTML = '';
  for (const p of state.players.filter((q) => !isB || q.team === me.team)) {
    const d = el('div', `member${p.id === state.actorId ? ' active' : ''}${p.id === selfId ? ' me' : ''}`);
    d.appendChild(el('div', 'm-name', `${p.isCpu ? '🤖' : p.connected ? '🙂' : '💤'} ${p.name}${p.id === selfId ? '（あなた）' : ''}`));
    d.appendChild(el('div', 'm-hand', `手札 ${p.handCount}枚`));
    if (p.stamp) d.appendChild(el('div', 'bubble', p.stamp.text));
    team.appendChild(d);
  }

  drawBento($('bento'), b.cards, {
    showDecl: isB,
    onPick: snackMode ? (c) => { const sc = selectedCard(); if (sc) act({ type: 'special', cardId: sc.id, targetId: c.id }); } : null,
  });
  $('bento').classList.toggle('snacking', snackMode);
  drawMeter($('meter'), b.cards);

  // 相手チーム
  $('opp').classList.toggle('hidden', !isB);
  if (isB) {
    const o = oppTeam();
    const actor = player(state.actorId);
    const theirTurn = actor && actor.team !== state.myTeam;
    $('opp-head').innerHTML = '';
    $('opp-head').appendChild(el('b', '', `相手 ${teamName(o.idx)}`));
    $('opp-head').appendChild(el('span', '', o.bento.done ? '　できあがり！' : `　のこり${o.bento.turnsLeft}手${theirTurn ? `・${actor.name}の番` : ''}`));
    drawBento($('opp-bento'), o.bento.cards, { small: true, showDecl: true });
    $('opp').classList.toggle('active', !!theirTurn);
  }

  // 状況の一言
  const st = $('status');
  st.className = 'status';
  if (state.step === 'turn' || state.step === 'fridge') {
    const actor = player(state.actorId);
    const who = actor ? `${isB ? state.teamInfo[actor.team].emoji : ''}${actor.name}` : '';
    if (myTurn) {
      st.classList.add('mine');
      if (snackMode) st.textContent = '😋 つまみ食いする食材を、お弁当箱からえらんでね';
      else if (!card) st.textContent = 'あなたの番！ 手札を1枚えらんでください';
      else if (card.special) st.textContent = `${card.emoji}${card.name}：${card.text}`;
      else if (isB) st.textContent = `${card.emoji}${card.name} は何のなかま？ 宣言して入れよう`;
      else st.textContent = '入れる？ こうかん？ それとも仲間におすそわけ？';
    } else if (state.step === 'fridge') {
      st.textContent = state.actorId === selfId ? '🧊 冷蔵庫から1枚えらんでね' : `🧊 ${who} が冷蔵庫をのぞいています…`;
    } else {
      st.textContent = `${who} が考えています…`;
    }
    startCountdown(st, myTurn || (state.step === 'fridge' && state.actorId === selfId));
  } else {
    clearInterval(countdownTimer);
    st.textContent = '';
  }

  // 手札
  const hand = $('hand');
  hand.innerHTML = '';
  for (const c of state.hand) {
    const fc = foodCard(c);
    fc.classList.add('in-hand');
    if (c.id === selected) fc.classList.add('selected');
    if (myTurn) {
      fc.classList.add('clickable');
      fc.onclick = () => { selected = selected === c.id ? null : c.id; snackMode = false; renderGame(); };
    }
    hand.appendChild(fc);
  }

  // ボタン
  const flags = state.turnFlags || {};
  const isSpecial = !!(card && card.special);
  const canFit = card && !isSpecial && used + sizeOf(card) <= 6;
  $('decl-row').classList.toggle('hidden', !isB || !myTurn || !card || isSpecial);
  document.querySelectorAll('#decl-row button').forEach((x) => { x.disabled = !canFit; });
  $('btn-place').classList.toggle('hidden', isSpecial || isB);
  $('btn-place').disabled = !myTurn || !card || isSpecial;
  $('btn-use').classList.toggle('hidden', !isSpecial);
  $('btn-use').disabled = !myTurn || !isSpecial || flags.special;
  $('btn-use').textContent = flags.special ? '✨ 特別カードは1手番に1枚' : snackMode ? 'やめる' : `✨ ${card && isSpecial ? card.name : ''}をつかう`;
  $('btn-swap').disabled = !myTurn || !card;
  $('actions').classList.toggle('dim', !myTurn);

  // おすそわけ（同じチームの仲間だけ）
  const gr = $('gift-row');
  gr.innerHTML = '';
  if (myTurn && card) {
    if (flags.gifted) {
      gr.appendChild(el('span', 'gift-label', '🎁 おすそわけはこの手番もう使いました'));
    } else {
      gr.appendChild(el('span', 'gift-label', '🎁 おすそわけ →'));
      for (const p of state.players) {
        if (p.id === selfId || (isB && p.team !== me.team)) continue;
        const btn = el('button', 'gift-btn', `${p.name}${p.stamp && p.stamp.key === 'help' ? ' 🙏' : ''}`);
        btn.disabled = p.handCount >= state.handMax;
        btn.onclick = () => act({ type: 'gift', cardId: card.id, toId: p.id });
        gr.appendChild(btn);
      }
    }
  }

  // スタンプ
  const stamps = $('stamps');
  if (!stamps.childElementCount) {
    for (const [key, text] of Object.entries(state.stamps)) {
      const btn = el('button', 'stamp', text);
      btn.onclick = () => socket.emit('stamp', { key });
      stamps.appendChild(btn);
    }
  }

  // ログ
  const logUl = $('log');
  logUl.innerHTML = '';
  state.log.slice().reverse().forEach((l) => logUl.appendChild(el('li', `log-${l.kind}`, l.text)));

  // 直前の一手を知らせる
  if (state.lastAction && state.lastAction.at !== lastActionAt) {
    lastActionAt = state.lastAction.at;
    const a = state.lastAction;
    const mine = !isB || a.team === state.myTeam;
    if (a.type === 'gift' && a.toId === selfId) toast(`🎁 ${nameOf(a.playerId)} から ${a.card.emoji}${a.card.name} をもらいました！`);
    else if (a.type === 'place' && a.card.trivia && a.playerId === selfId) toast(`💡 ${a.card.trivia}`);
    else if (a.type === 'snack' && mine) toast(`😋 ${nameOf(a.playerId)} が ${a.card.emoji}${a.card.name} をつまみ食い！`);
    else if (a.type === 'shopping' && mine) toast(`🛒 ${nameOf(a.playerId)} の買い出し！ 1枚ずつ引きました`);
  }

  renderFridge();
  renderCheck();
  renderResult();
}

function renderFridge() {
  const ov = $('fridge');
  if (state.step !== 'fridge' || !state.fridge) {
    ov.classList.add('hidden');
    return;
  }
  ov.classList.remove('hidden');
  const box = $('fridge-cards');
  box.innerHTML = '';
  for (const c of state.fridge) {
    const fc = foodCard(c);
    fc.classList.add('in-hand', 'clickable');
    fc.onclick = () => socket.emit('act', { type: 'fridgePick', cardId: c.id });
    box.appendChild(fc);
  }
}

/* ---------------- ダウト ---------------- */

function renderCheck() {
  const ov = $('check');
  if (state.step !== 'check') {
    ov.classList.add('hidden');
    return;
  }
  ov.classList.remove('hidden');
  const mine = myTeam().bento;
  const opp = oppTeam();
  const done = mine.checkDone;
  const marks = {};
  mine.doubts.forEach((id) => { marks[id] = 'doubt'; });
  $('check-head').textContent = `相手 ${teamName(opp.idx)} のお弁当（札の上の印＝相手の宣言）`;
  drawBento($('check-bento'), opp.bento.cards, {
    showDecl: true,
    marks,
    onPick: done ? null : (c) => socket.emit('act', { type: 'doubt', cardId: c.id }),
  });
  $('check-count').textContent = mine.doubts.length
    ? `🔍 ダウト ${mine.doubts.length}つ：${opp.bento.cards.filter((c) => mine.doubts.includes(c.id)).map((c) => c.name).join('、')}`
    : 'まだダウトはありません（全部正しいと思えば、そのまま決定）';
  $('btn-check-done').disabled = done;
  $('btn-check-done').textContent = done ? '決定ずみ' : 'これで決定';
  const oppDone = opp.bento.checkDone;
  const s = Math.max(0, Math.ceil(((state.deadline || Date.now()) - Date.now()) / 1000));
  $('check-wait').textContent = done
    ? `相手チームを待っています…${oppDone ? '' : `（あと${s}秒）`}`
    : `${oppDone ? '相手チームはもう決めました。' : ''}あと${s}秒`;
}

/* ---------------- 答え合わせ ---------------- */

function breakdownRows(r) {
  return [
    ['比率 3:2:1', r.perfect ? 'ぴったり！' : `${r.missing}マスずれ`, r.ratio, 50],
    ['彩り', `${r.colors}色`, r.color, 15],
    ['ヘルシー', r.junk ? `揚げ物など${r.junk}つ` : 'ばっちり', r.health, 15],
    ['満足度', `😋${r.yum} ${r.yumLabel}`, r.yumPts, 10],
    ['お題', r.odaiOk ? 'クリア！' : 'ざんねん', r.bonus, 10],
  ];
}

function resultTable(r, check) {
  const tb = el('table', 'breakdown');
  const rows = breakdownRows(r);
  if (check && battle()) {
    rows.push(['ダウト', `当たり${check.hits.length}`, check.gain, null]);
    if (check.defense) rows.push(['ぬれぎぬ', '相手のダウトはずれ', check.defense, null]);
  }
  for (const [label, note, pts, max] of rows) {
    const tr = el('tr');
    tr.appendChild(el('th', '', label));
    tr.appendChild(el('td', 'note', note));
    tr.appendChild(el('td', 'pts', max === null ? `+${pts}` : `${pts} / ${max}`));
    tb.appendChild(tr);
  }
  return tb;
}

/** そのチームのお弁当に、相手のダウト結果の印をつける */
function marksFor(otherTeam) {
  const m = {};
  if (!otherTeam || !otherTeam.bento.check) return m;
  const c = otherTeam.bento.check;
  c.hits.forEach((id) => { m[id] = 'hit'; });
  c.misses.forEach((id) => { m[id] = 'miss'; });
  c.escaped.forEach((id) => { m[id] = 'escaped'; });
  return m;
}

function renderResult() {
  const ov = $('result');
  if (state.step !== 'result') {
    ov.classList.add('hidden');
    return;
  }
  ov.classList.remove('hidden');
  const body = $('result-body');
  body.innerHTML = '';
  const isB = battle();
  const trivia = new Map();

  if (!isB) {
    const r = myBento().result;
    $('result-title').textContent = r.perfect ? `✨ 魔法の比率！ ${r.total}点` : `🍱 ${state.bentoNo}つめ完成 ${r.total}点`;
    const col = el('div', 'res-col');
    const bx = el('div', 'bento small mid');
    drawBento(bx, myBento().cards, { small: true });
    col.appendChild(bx);
    col.appendChild(el('div', 'result-ratio', `🥦${r.counts.fiber} : 🍚${r.counts.carb} : 🍗${r.counts.protein}（めやす 3:2:1）`));
    col.appendChild(resultTable(r));
    body.appendChild(col);
  } else {
    const pts = (t) => t.bento.result.total + t.bento.check.gain + t.bento.check.defense;
    const [a, b] = state.teams;
    const win = pts(a) === pts(b) ? -1 : pts(a) > pts(b) ? 0 : 1;
    $('result-title').textContent = win < 0
      ? `🍱 ${state.bentoNo}つめ 引き分け！`
      : `🍱 ${state.bentoNo}つめは ${teamName(win)} の勝ち！`;
    for (const t of state.teams) {
      const other = state.teams[1 - t.idx];
      const col = el('div', `res-col t${t.idx}${t.idx === state.myTeam ? ' mine' : ''}`);
      col.appendChild(el('h3', '', `${teamName(t.idx)}${t.idx === state.myTeam ? '（あなた）' : ''}  ${pts(t)}点`));
      const bx = el('div', 'bento small mid');
      drawBento(bx, t.bento.cards, { small: true, showDecl: true, marks: marksFor(other) });
      col.appendChild(bx);
      const r = t.bento.result;
      col.appendChild(el('div', 'result-ratio', `本当は 🥦${r.counts.fiber} : 🍚${r.counts.carb} : 🍗${r.counts.protein}`));
      col.appendChild(resultTable(r, t.bento.check));
      body.appendChild(col);
      for (const c of t.bento.cards) if (c.decl !== c.attr && c.trivia) trivia.set(c.key, `${c.emoji}${c.name}：${c.trivia}`);
    }
    body.appendChild(el('p', 'legend', '印：🔍⭕ダウト成功　🔍✕ダウト失敗　💨まちがいを見のがし　🥦→🍚＝宣言→本当'));
  }
  const tipText = trivia.size ? [...trivia.values()].join('\n') : state.tip;
  $('result-tip').textContent = `💡 ${tipText}`;
  const last = state.bentoNo >= state.bentoCount;
  $('btn-next').textContent = last ? '結果を見る' : 'つぎのお弁当へ';
  $('btn-next').classList.toggle('hidden', !isHost());
  $('result-wait').textContent = isHost() ? '' : 'ホストが「つぎへ」を押すと進みます（しばらくすると自動で進みます）';
}

function startCountdown(st, mine) {
  clearInterval(countdownTimer);
  if (!state.deadline || !mine) return;
  const base = st.textContent;
  const tick = () => {
    const s = Math.max(0, Math.ceil((state.deadline - Date.now()) / 1000));
    st.textContent = `${base}（あと${s}秒）`;
  };
  tick();
  countdownTimer = setInterval(tick, 500);
}

/* ---------------- 最終結果 ---------------- */

function renderEnd() {
  showScreen('screen-end');
  clearInterval(countdownTimer);
  const f = state.final;
  const h = $('history');
  h.innerHTML = '';
  if (f.mode === 'battle') {
    const mine = state.myTeam;
    $('final-emoji').textContent = f.winner < 0 ? '🤝' : f.winner === mine ? '🏆' : '🍙';
    $('final-title').textContent = f.winner < 0 ? '引き分け！' : `${teamName(f.winner)} の勝ち！`;
    $('final-score').textContent = `${teamName(0)} ${f.totals[0]}点　対　${teamName(1)} ${f.totals[1]}点`;
  } else {
    $('final-emoji').textContent = f.emoji;
    $('final-title').textContent = f.title;
    $('final-score').textContent = `チーム合計 ${f.total}点 / ${f.max}点　魔法の比率 ${f.perfects}回`;
  }
  for (const round of state.history) {
    for (const t of round.teams) {
      const box = el('div', `h-item${f.mode === 'battle' ? ` t${t.idx}` : ''}`);
      const who = f.mode === 'battle' ? `${state.teamInfo[t.idx].emoji} ` : '';
      box.appendChild(el('div', 'h-head', `${who}${round.no}つめ「${round.odai.title}」 ${t.roundPts}点${t.result.perfect ? ' ✨' : ''}`));
      const bento = el('div', 'bento small');
      drawBento(bento, t.cards, { small: true, showDecl: f.mode === 'battle' });
      box.appendChild(bento);
      box.appendChild(el('div', 'h-yum', `😋${t.result.yum} ${t.result.yumLabel}`));
      h.appendChild(box);
    }
  }
  $('btn-again').classList.toggle('hidden', !isHost());
  $('end-wait').classList.toggle('hidden', isHost());
}

// スタンプの吹き出しを消す・ダウトの残り秒数を更新するため、ときどき描きなおす
setInterval(() => {
  if (!state || state.phase !== 'playing') return;
  let changed = state.step === 'check';
  for (const p of state.players) {
    if (p.stamp && Date.now() - p.stamp.at > 8000) { p.stamp = null; changed = true; }
  }
  if (changed) renderGame();
}, 1000);
