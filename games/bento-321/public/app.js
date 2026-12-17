/* -------------------------------------------------------------------------
 * 3:2:1 お弁当箱ゲーム — 画面側
 *   進行はすべてサーバー。ここは state を描いて、入力を送るだけ。
 * ---------------------------------------------------------------------- */

const socket = io('/games/bento-321'); // ← ネームスペース必須

const NAME_KEY = 'bento-321:name';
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
$('btn-leave').onclick = () => { socket.emit('leaveRoom'); state = null; showScreen('screen-start'); };
$('btn-again').onclick = () => socket.emit('playAgain');
$('btn-next').onclick = () => socket.emit('next');

function act(payload) {
  socket.emit('act', payload);
  selected = null;
  snackMode = false;
}
$('btn-place').onclick = () => { if (selected) act({ type: 'place', cardId: selected }); };
$('btn-swap').onclick = () => { if (selected) act({ type: 'swap', cardId: selected }); };
$('btn-use').onclick = () => {
  const card = selectedCard();
  if (!card || !card.special) return;
  if (card.special === 'snack') {
    if (!state.bento.cards.length) return toast('お弁当箱がまだ空っぽです。');
    snackMode = !snackMode;
    renderGame();
    return;
  }
  act({ type: 'special', cardId: card.id });
};

/* ---------------- 通信 ---------------- */

socket.on('joined', (d) => { selfId = d.selfId; });
socket.on('errorMsg', (m) => toast(m));
socket.on('state', (s) => { state = s; render(); });
socket.on('disconnect', () => toast('サーバーとの接続が切れました。'));

let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 3400);
}

/* ---------------- 描画 ---------------- */

function showScreen(id) {
  ['screen-start', 'screen-lobby', 'screen-game', 'screen-end'].forEach((s) => {
    $(s).classList.toggle('hidden', s !== id);
  });
}

function isHost() { return state && state.hostId === selfId; }
function nameOf(id) {
  const p = state.players.find((q) => q.id === id);
  return p ? p.name : '';
}
function selectedCard() {
  return state && state.hand ? state.hand.find((c) => c.id === selected) : null;
}

function render() {
  if (!state) return showScreen('screen-start');
  if (state.phase === 'lobby') return renderLobby();
  if (state.phase === 'ended') return renderEnd();
  renderGame();
}

function renderLobby() {
  showScreen('screen-lobby');
  $('lobby-code').textContent = state.code;
  const ul = $('lobby-players');
  ul.innerHTML = '';
  for (let i = 0; i < 3; i++) {
    const p = state.players[i];
    const li = el('li', p ? '' : 'empty');
    if (p) {
      li.textContent = `${p.isCpu ? '🤖' : '🙂'} ${p.name}${p.id === state.hostId ? '（ホスト）' : ''}${p.id === selfId ? '＝あなた' : ''}`;
    } else {
      li.textContent = '空き（はじめるとCPUが入ります）';
    }
    ul.appendChild(li);
  }
  $('btn-start').classList.toggle('hidden', !isHost());
  $('lobby-wait').classList.toggle('hidden', isHost());
}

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
  const d = el('div', `food ${card.attr}${card.junk ? ' junk' : ''}${opts.small ? ' small' : ''}${sizeOf(card) > 1 ? ' big' : ''}`);
  d.appendChild(el('div', 'f-attr', `${MARK[card.attr]} ${ANAME[card.attr]}${sizeOf(card) > 1 ? '×2' : ''}`));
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
    const i = SLOT_ATTR.findIndex((a, k) => a === c.attr && !slots[k]);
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

function drawBento(container, cards, small) {
  container.innerHTML = '';
  const slots = layoutBento(cards);
  slots.forEach((s, i) => {
    if (s && s.cont && s.span) return; // 大盛りの2マスめは、1マスめを縦に伸ばして表す
    const cell = el('div', `cell s${i} want-${SLOT_ATTR[i]}`);
    // 左の列=0,1,2 右の列=3,4,5（上から）
    cell.style.gridColumn = i < 3 ? '1' : '2';
    const spans = s && !s.cont && slots[i + 1] && slots[i + 1].span && slots[i + 1].card === s.card;
    cell.style.gridRow = `${(i % 3) + 1}${spans ? ' / span 2' : ''}`;
    if (s) {
      const c = s.card;
      cell.classList.add('filled');
      if (c.attr !== SLOT_ATTR[i]) cell.classList.add('wrong');
      if (s.cont) cell.appendChild(el('div', 'placeholder', `${c.emoji}…`));
      else cell.appendChild(foodCard(c, { small: true }));
      if (!small && state.lastAction && state.lastAction.type === 'place' && state.lastAction.card.id === c.id) {
        cell.classList.add('pop');
      }
      if (!small && snackMode) {
        cell.classList.add('snack-target');
        cell.onclick = () => {
          const card = selectedCard();
          if (card) act({ type: 'special', cardId: card.id, targetId: c.id });
        };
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
  cards.forEach((c) => { n[c.attr] += sizeOf(c); });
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
  // おいしさ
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
  const label = yum >= 12 ? '大満足' : yum >= 10 ? '満足' : `${yum}`;
  row.appendChild(el('span', `m-num${yum >= 12 ? ' ok' : ''}`, label));
  container.appendChild(row);
}

let countdownTimer = null;
function renderGame() {
  showScreen('screen-game');
  const b = state.bento;
  const myTurn = state.step === 'turn' && state.actorId === selfId;
  if (!myTurn) { selected = null; snackMode = false; }
  if (selected && !selectedCard()) { selected = null; snackMode = false; }
  const card = selectedCard();
  if (!card || card.special !== 'snack') snackMode = false;

  $('bento-no').textContent = `🍱 ${state.bentoNo} / ${state.bentoCount}`;
  $('odai').innerHTML = '';
  $('odai').appendChild(el('b', '', `お題「${b.odai.title}」`));
  $('odai').appendChild(el('span', '', b.odai.text));
  const used = b.cards.reduce((s, c) => s + sizeOf(c), 0);
  $('turns').textContent = `のこり ${b.turnsLeft} 手`;
  $('turns').classList.toggle('low', b.turnsLeft <= 6 - used && used < 6);

  // チーム
  const team = $('team');
  team.innerHTML = '';
  for (const p of state.players) {
    const d = el('div', `member${p.id === state.actorId ? ' active' : ''}${p.id === selfId ? ' me' : ''}`);
    d.appendChild(el('div', 'm-name', `${p.isCpu ? '🤖' : p.connected ? '🙂' : '💤'} ${p.name}${p.id === selfId ? '（あなた）' : ''}`));
    d.appendChild(el('div', 'm-hand', `手札 ${p.handCount}枚`));
    if (p.stamp) d.appendChild(el('div', 'bubble', p.stamp.text));
    team.appendChild(d);
  }

  drawBento($('bento'), b.cards, false);
  $('bento').classList.toggle('snacking', snackMode);
  drawMeter($('meter'), b.cards);

  // 状況の一言
  const st = $('status');
  st.className = 'status';
  if (state.step === 'turn' || state.step === 'fridge') {
    if (myTurn) {
      st.classList.add('mine');
      if (snackMode) st.textContent = '😋 つまみ食いする食材を、お弁当箱からえらんでね';
      else if (!card) st.textContent = 'あなたの番！ 手札を1枚えらんでください';
      else if (card.special) st.textContent = `${card.emoji}${card.name}：${card.text}`;
      else st.textContent = '入れる？ こうかん？ それとも仲間におすそわけ？';
    } else if (state.step === 'fridge') {
      st.textContent = state.actorId === selfId ? '🧊 冷蔵庫から1枚えらんでね' : `🧊 ${nameOf(state.actorId)} が冷蔵庫をのぞいています…`;
    } else {
      st.textContent = `${nameOf(state.actorId)} が考えています…`;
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
  $('btn-place').classList.toggle('hidden', isSpecial);
  $('btn-place').disabled = !myTurn || !card || isSpecial;
  $('btn-use').classList.toggle('hidden', !isSpecial);
  $('btn-use').disabled = !myTurn || !isSpecial || flags.special;
  $('btn-use').textContent = flags.special ? '✨ 特別カードは1手番に1枚' : snackMode ? 'やめる' : `✨ ${card && isSpecial ? card.name : ''}をつかう`;
  $('btn-swap').disabled = !myTurn || !card;
  $('actions').classList.toggle('dim', !myTurn);

  // おすそわけ
  const gr = $('gift-row');
  gr.innerHTML = '';
  if (myTurn && card) {
    if (flags.gifted) {
      gr.appendChild(el('span', 'gift-label', '🎁 おすそわけはこの手番もう使いました'));
    } else {
      gr.appendChild(el('span', 'gift-label', '🎁 おすそわけ →'));
      for (const p of state.players) {
        if (p.id === selfId) continue;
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
    if (a.type === 'gift' && a.toId === selfId) toast(`🎁 ${nameOf(a.playerId)} から ${a.card.emoji}${a.card.name} をもらいました！`);
    else if (a.type === 'place' && a.card.trivia && a.playerId === selfId) toast(`💡 ${a.card.trivia}`);
    else if (a.type === 'snack') toast(`😋 ${nameOf(a.playerId)} が ${a.card.emoji}${a.card.name} をつまみ食い！`);
    else if (a.type === 'shopping') toast(`🛒 ${nameOf(a.playerId)} の買い出し！ みんな1枚ずつ引きました`);
  }

  renderFridge();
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

function breakdownRows(r) {
  return [
    ['比率 3:2:1', r.perfect ? 'ぴったり！' : `${r.missing}マスずれ`, r.ratio, 50],
    ['彩り', `${r.colors}色`, r.color, 15],
    ['ヘルシー', r.junk ? `揚げ物など${r.junk}つ` : 'ばっちり', r.health, 15],
    ['満足度', `😋${r.yum} ${r.yumLabel}`, r.yumPts, 10],
    ['お題', r.odaiOk ? 'クリア！' : 'ざんねん', r.bonus, 10],
  ];
}

function renderResult() {
  const ov = $('result');
  const b = state.bento;
  if (state.step !== 'result' || !b.result) {
    ov.classList.add('hidden');
    return;
  }
  ov.classList.remove('hidden');
  const r = b.result;
  $('result-title').textContent = r.perfect
    ? `✨ 魔法の比率！ ${r.total}点`
    : `🍱 ${state.bentoNo}つめ完成 ${r.total}点`;
  drawBento($('result-bento'), b.cards, true);
  $('result-ratio').textContent = `🥦${r.counts.fiber} : 🍚${r.counts.carb} : 🍗${r.counts.protein}（めやす 3:2:1）`;
  const tb = $('result-table');
  tb.innerHTML = '';
  for (const [label, note, pts, max] of breakdownRows(r)) {
    const tr = el('tr');
    tr.appendChild(el('th', '', label));
    tr.appendChild(el('td', 'note', note));
    tr.appendChild(el('td', 'pts', `${pts} / ${max}`));
    tb.appendChild(tr);
  }
  $('result-tip').textContent = `💡 ${b.tip}`;
  const last = state.bentoNo >= state.bentoCount;
  $('btn-next').textContent = last ? '結果を見る' : 'つぎのお弁当へ';
  $('btn-next').classList.toggle('hidden', !isHost());
  $('result-wait').textContent = isHost() ? '' : 'ホストが「つぎへ」を押すと進みます（しばらくすると自動で進みます）';
}

function renderEnd() {
  showScreen('screen-end');
  clearInterval(countdownTimer);
  const f = state.final;
  $('final-emoji').textContent = f.emoji;
  $('final-title').textContent = f.title;
  $('final-score').textContent = `チーム合計 ${f.total}点 / ${f.max}点　魔法の比率 ${f.perfects}回`;
  const h = $('history');
  h.innerHTML = '';
  for (const item of state.history) {
    const box = el('div', 'h-item');
    box.appendChild(el('div', 'h-head', `${item.no}つめ「${item.odai.title}」 ${item.result.total}点${item.result.perfect ? ' ✨' : ''}`));
    const bento = el('div', 'bento small');
    drawBento(bento, item.cards, true);
    box.appendChild(bento);
    box.appendChild(el('div', 'h-yum', `😋${item.result.yum} ${item.result.yumLabel}`));
    h.appendChild(box);
  }
  $('btn-again').classList.toggle('hidden', !isHost());
  $('end-wait').classList.toggle('hidden', isHost());
}

// スタンプの吹き出しを時間で消すため、ときどき描きなおす
setInterval(() => {
  if (!state || state.phase !== 'playing') return;
  let changed = false;
  for (const p of state.players) {
    if (p.stamp && Date.now() - p.stamp.at > 8000) { p.stamp = null; changed = true; }
  }
  if (changed) renderGame();
}, 1000);
