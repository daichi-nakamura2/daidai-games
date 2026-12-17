// ============================================================
// 3:2:1 お弁当箱ゲーム — サーバーロジック
//   書籍『魔法の比率は3:2:1 お弁当箱ダイエット』の考え方をもとにした
//   3人協力ゲーム。お弁当箱(6マス)に 食物繊維3：炭水化物2：たんぱく質1 を詰める。
//
//   進行はすべてサーバー側。手札は本人にだけ送る。
//   通信は Socket.io のネームスペース `/games/bento-321`。
//
//   1手番の流れ:
//     (手番を使わずに) おすそわけ1回・特別カード1枚まで
//     → 入れる か こうかん（ここで手番が終わる）
// ============================================================

const C = require('./cards');

let io = null;

/** @type {Map<string, object>} 部屋コード -> 部屋 */
const rooms = new Map();

const ATTRS = ['fiber', 'carb', 'protein'];
const TARGET = { fiber: 3, carb: 2, protein: 1 };
const SLOTS = 6;
const TEAM_SIZE = 3;
const HAND_SIZE = 4; // 手番の終わりにここまで補充
const HAND_MAX = 6; // おすそわけ・買い出しでふくらんでもここまで
const BENTO_COUNT = 3;
const TURNS_PER_BENTO = 7;
const TURN_SECONDS = 45;
const RESULT_SECONDS = 25;
const STAMP_MS = 8000;

const CPU_NAMES = ['モグ', 'サクラ', 'タロウ', 'ハナ'];

const STAMPS = {
  fiber: '🥦 食物繊維あるよ',
  carb: '🍚 炭水化物あるよ',
  protein: '🍗 たんぱく質あるよ',
  nofiber: '🙅 食物繊維ないの…',
  help: '🙏 なにかちょうだい',
  go: '👉 おまかせ！',
  nice: '👏 ナイス！',
  sorry: '🙏 ごめん！',
};

const TIPS = [
  'お弁当の半分は食物繊維。かさはたっぷりなのに、食べすぎになりにくいのが3:2:1のいいところ。',
  '野菜から先に食べると、血糖値の上がり方がゆるやかになると言われています。',
  'かぼちゃ・いも・とうもろこしは、野菜っぽく見えても炭水化物のなかま。',
  '揚げ物は同じ大きさでもカロリーが高め。入れるなら1つまでに。',
  '色が多いお弁当ほど、いろいろな栄養がとれます。赤・黄・緑を意識してみよう。',
  'たんぱく質は6分の1でOK。主役にしすぎないのがコツ。',
  'がまんしすぎると続きません。きんぴらやきのこソテーのように、ヘルシーでおいしいおかずを味方に。',
];

// ------------------------------------------------------------
// 小さな道具
// ------------------------------------------------------------

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function makeRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function guard(label, fn) {
  try {
    fn();
  } catch (err) {
    console.error(`❌ bento-321 (${label}):`, err && err.stack ? err.stack : err);
  }
}

const sizeOf = (c) => c.size || 1;
const usedSlots = (cards) => cards.reduce((s, c) => s + sizeOf(c), 0);
const freshStamp = (p, keys) => p.stamp && Date.now() - p.stamp.at < STAMP_MS && keys.includes(p.stamp.key);

function newPlayer({ id, name, isCpu = false }) {
  return { id, name, isCpu, auto: isCpu, connected: true, hand: [], stamp: null };
}

function createRoom(hostId, hostName) {
  const room = {
    code: makeRoomCode(),
    hostId,
    players: new Map(),
    order: [],
    phase: 'lobby', // lobby / playing / ended
    step: null, // turn / fridge / result
    actorId: null,
    turnFlags: { gifted: false, special: false },
    fridge: null,
    deck: [],
    discard: [],
    bentoNo: 0,
    bento: null,
    odaiList: [],
    history: [],
    log: [],
    timer: null,
    onTimeout: null,
    deadline: null,
    lastAction: null,
  };
  room.players.set(hostId, newPlayer({ id: hostId, name: hostName }));
  rooms.set(room.code, room);
  return room;
}

function log(room, text, kind = 'info') {
  room.log.push({ text, kind, at: Date.now() });
  if (room.log.length > 40) room.log.shift();
}

function humansConnected(room) {
  return [...room.players.values()].some((p) => !p.isCpu && p.connected);
}

function teammates(room, p) {
  return room.order.map((id) => room.players.get(id)).filter((q) => q && q.id !== p.id);
}

// ------------------------------------------------------------
// 山札
// ------------------------------------------------------------

function drawOne(room) {
  if (room.deck.length === 0) {
    if (room.discard.length === 0) return null;
    room.deck = shuffle(room.discard);
    room.discard = [];
    log(room, '山札がなくなったので、捨て札をまぜなおしました。', 'system');
  }
  return room.deck.pop();
}

function refill(room, p) {
  while (p.hand.length < HAND_SIZE) {
    const c = drawOne(room);
    if (!c) break;
    p.hand.push(c);
  }
}

// ------------------------------------------------------------
// 採点（1つ100点）
// ------------------------------------------------------------

function countAttrs(cards) {
  const n = { fiber: 0, carb: 0, protein: 0 };
  for (const c of cards) if (c.attr) n[c.attr] += sizeOf(c);
  return n;
}

function yumOf(cards) {
  return cards.reduce((s, c) => s + (c.yum || 0), 0);
}

function yumScore(yum) {
  if (yum >= 12) return { pts: 10, label: '大満足！' };
  if (yum >= 10) return { pts: 6, label: '満足' };
  if (yum >= 8) return { pts: 3, label: 'ちょっと物足りない' };
  return { pts: 0, label: 'お腹ぺこぺこ…' };
}

function scoreBento(cards, odai) {
  const n = countAttrs(cards);
  // 3:2:1 に足りないマスの数（空きマスもここに入る）
  const missing = ATTRS.reduce((s, a) => s + Math.max(0, TARGET[a] - n[a]), 0);
  const ratio = Math.max(0, 50 - 15 * missing);
  const colors = new Set(cards.map((c) => c.color)).size;
  const color = colors >= 5 ? 15 : colors === 4 ? 10 : colors === 3 ? 6 : colors === 2 ? 3 : 0;
  const junk = cards.filter((c) => c.junk).length;
  const health = Math.max(0, 15 - 8 * junk);
  const yum = yumOf(cards);
  const ys = yumScore(yum);
  const odaiOk = odai.check(cards);
  const bonus = odaiOk ? 10 : 0;
  return {
    counts: n,
    missing,
    perfect: missing === 0,
    ratio,
    colors,
    color,
    junk,
    health,
    yum,
    yumPts: ys.pts,
    yumLabel: ys.label,
    odaiOk,
    bonus,
    total: ratio + color + health + ys.pts + bonus,
  };
}

function titleFor(total) {
  if (total >= 275) return { title: '魔法の比率マスター', emoji: '👑' };
  if (total >= 250) return { title: 'お弁当名人チーム', emoji: '🏅' };
  if (total >= 215) return { title: 'ヘルシー弁当チーム', emoji: '🥗' };
  if (total >= 170) return { title: 'お弁当見習いチーム', emoji: '🍱' };
  return { title: 'まずは食物繊維から！', emoji: '🥦' };
}

// ------------------------------------------------------------
// 状態の送信（手札と冷蔵庫の中身は本人にだけ）
// ------------------------------------------------------------

function publicPlayer(p) {
  return {
    id: p.id,
    name: p.name,
    isCpu: p.isCpu,
    auto: p.auto,
    connected: p.connected,
    handCount: p.hand.length,
    stamp: p.stamp && Date.now() - p.stamp.at < STAMP_MS ? p.stamp : null,
  };
}

function baseState(room) {
  const b = room.bento;
  return {
    code: room.code,
    hostId: room.hostId,
    phase: room.phase,
    step: room.step,
    actorId: room.actorId,
    deadline: room.deadline,
    turnFlags: room.turnFlags,
    players: (room.order.length ? room.order : [...room.players.keys()])
      .map((id) => room.players.get(id))
      .filter(Boolean)
      .map(publicPlayer),
    target: TARGET,
    slots: SLOTS,
    handMax: HAND_MAX,
    bentoNo: room.bentoNo,
    bentoCount: BENTO_COUNT,
    bento: b && {
      cards: b.cards,
      turnsLeft: b.turnsLeft,
      yum: yumOf(b.cards),
      odai: { title: b.odai.title, text: b.odai.text },
      result: b.result,
      tip: b.tip,
    },
    history: room.history,
    final: room.phase === 'ended' ? room.final : null,
    deckCount: room.deck.length,
    lastAction: room.lastAction,
    log: room.log.slice(-14),
    stamps: STAMPS,
  };
}

function broadcast(room) {
  const base = baseState(room);
  for (const p of room.players.values()) {
    if (p.isCpu || !p.connected) continue;
    const fridge = room.step === 'fridge' && room.fridge && room.fridge.playerId === p.id ? room.fridge.cards : null;
    io.to(p.id).emit('state', { ...base, hand: p.hand, fridge });
  }
}

// ------------------------------------------------------------
// 入力待ちの管理
// ------------------------------------------------------------

function clearTimer(room) {
  if (room.timer) clearTimeout(room.timer);
  room.timer = null;
  room.onTimeout = null;
  room.deadline = null;
}

function setTimer(room, ms, fn, showDeadline) {
  clearTimer(room);
  if (showDeadline) room.deadline = Date.now() + ms;
  room.onTimeout = fn;
  room.timer = setTimeout(() => {
    const f = room.onTimeout;
    room.timer = null;
    room.onTimeout = null;
    if (f) guard('timeout', f);
  }, ms);
}

/** 人の手番の制限時間（おすそわけ・特別カードのあとは時間をもどす） */
function armHumanTimer(room, p) {
  setTimer(room, TURN_SECONDS * 1000, () => {
    log(room, `⏰ ${p.name} の時間切れ。おまかせで進めます。`, 'system');
    if (room.step === 'fridge') fridgePick(room, p, bestFridgeCard(room).id);
    cpuTakeTurn(room, p);
  }, true);
}

// ------------------------------------------------------------
// 進行
// ------------------------------------------------------------

function startGame(room) {
  while (room.players.size < TEAM_SIZE) addCpu(room);
  room.order = shuffle([...room.players.keys()]);
  room.deck = shuffle(C.buildDeck());
  room.discard = [];
  room.history = [];
  room.log = [];
  room.final = null;
  room.bentoNo = 0;
  room.odaiList = shuffle(C.ODAI).slice(0, BENTO_COUNT);
  for (const p of room.players.values()) {
    p.hand = [];
    p.stamp = null;
    refill(room, p);
  }
  room.phase = 'playing';
  log(room, 'お弁当づくり、スタート！ 3つのお弁当を3:2:1で詰めよう。', 'system');
  startBento(room);
}

function startBento(room) {
  room.bentoNo++;
  const odai = room.odaiList[room.bentoNo - 1];
  room.bento = {
    cards: [],
    turnsLeft: TURNS_PER_BENTO,
    odai,
    result: null,
    tip: TIPS[Math.floor(Math.random() * TIPS.length)],
  };
  room.lastAction = null;
  for (const p of room.players.values()) p.stamp = null;
  log(room, `🍱 ${room.bentoNo}つめのお弁当。お題は「${odai.title}」— ${odai.text}`, 'system');
  room.turnIdx = (room.bentoNo - 1) % room.order.length;
  for (const p of room.players.values()) if (p.isCpu) cpuStampAtStart(room, p);
  startTurn(room);
}

function startTurn(room) {
  const b = room.bento;
  if (usedSlots(b.cards) >= SLOTS || b.turnsLeft <= 0) return finishBento(room);
  const id = room.order[room.turnIdx % room.order.length];
  const p = room.players.get(id);
  room.step = 'turn';
  room.actorId = id;
  room.turnFlags = { gifted: false, special: false };
  room.fridge = null;
  if (!p || p.auto) {
    setTimer(room, 1300 + Math.random() * 900, () => cpuTakeTurn(room, p), false);
  } else {
    armHumanTimer(room, p);
  }
  broadcast(room);
}

function endTurn(room, p) {
  refill(room, p);
  room.bento.turnsLeft--;
  room.turnIdx++;
  startTurn(room);
}

const MARK = { fiber: '🥦', carb: '🍚', protein: '🍗' };

function canPlace(room, card) {
  return !!card && !card.special && usedSlots(room.bento.cards) + sizeOf(card) <= SLOTS;
}

function doPlace(room, p, cardId) {
  const b = room.bento;
  const i = p.hand.findIndex((c) => c.id === cardId);
  if (i < 0 || !canPlace(room, p.hand[i])) return false;
  const [card] = p.hand.splice(i, 1);
  b.cards.push({ ...card, by: p.id });
  const over = countAttrs(b.cards)[card.attr] > TARGET[card.attr];
  room.lastAction = { type: 'place', playerId: p.id, card, over, at: Date.now() };
  log(room, `${p.name} が ${card.emoji}${card.name}（${MARK[card.attr]}${sizeOf(card) > 1 ? '×2' : ''}）を入れました${over ? '…ちょっと多いかも' : ''}`, over ? 'warn' : 'good');
  if (card.trivia) log(room, `💡 ${card.trivia}`, 'tip');
  endTurn(room, p);
  return true;
}

function doSwap(room, p, cardId) {
  const i = p.hand.findIndex((c) => c.id === cardId);
  if (i < 0) return false;
  const [card] = p.hand.splice(i, 1);
  room.discard.push(card);
  room.lastAction = { type: 'swap', playerId: p.id, card, at: Date.now() };
  log(room, `${p.name} は ${card.emoji}${card.name} を手ばなして引きなおしました。`, 'info');
  endTurn(room, p);
  return true;
}

/** おすそわけ: 手番を使わずに、仲間へ1枚（1手番に1回） */
function doGift(room, p, cardId, toId) {
  if (room.turnFlags.gifted || room.step !== 'turn') return false;
  const to = room.players.get(toId);
  if (!to || to.id === p.id || to.hand.length >= HAND_MAX) return false;
  const i = p.hand.findIndex((c) => c.id === cardId);
  if (i < 0) return false;
  const [card] = p.hand.splice(i, 1);
  to.hand.push(card);
  room.turnFlags.gifted = true;
  room.lastAction = { type: 'gift', playerId: p.id, toId: to.id, card, at: Date.now() };
  log(room, `🎁 ${p.name} → ${to.name} に ${card.emoji}${card.name} をおすそわけ`, 'good');
  if (to.stamp && to.stamp.key === 'help') to.stamp = null;
  return true;
}

/** 特別カード（1手番に1枚、手番は使わない） */
function doSpecial(room, p, cardId, targetId) {
  if (room.turnFlags.special || room.step !== 'turn') return false;
  const i = p.hand.findIndex((c) => c.id === cardId);
  if (i < 0 || !p.hand[i].special) return false;
  const card = p.hand[i];
  const b = room.bento;

  if (card.special === 'snack') {
    const k = b.cards.findIndex((c) => c.id === targetId);
    if (k < 0) return false;
    p.hand.splice(i, 1);
    const [eaten] = b.cards.splice(k, 1);
    room.discard.push(card, eaten);
    room.turnFlags.special = true;
    room.lastAction = { type: 'snack', playerId: p.id, card: eaten, at: Date.now() };
    log(room, `😋 ${p.name} が ${eaten.emoji}${eaten.name} をつまみ食い！ マスが1つ空きました。`, 'good');
    return true;
  }

  if (card.special === 'shopping') {
    p.hand.splice(i, 1);
    room.discard.push(card);
    room.turnFlags.special = true;
    let got = 0;
    for (const id of room.order) {
      const q = room.players.get(id);
      if (q.hand.length >= HAND_MAX) continue;
      const c = drawOne(room);
      if (c) { q.hand.push(c); got++; }
    }
    room.lastAction = { type: 'shopping', playerId: p.id, at: Date.now() };
    log(room, `🛒 ${p.name} の買い出しで、${got}人が1枚ずつ引きました。`, 'good');
    return true;
  }

  if (card.special === 'fridge') {
    const peek = [];
    for (let k = 0; k < 3; k++) {
      const c = drawOne(room);
      if (c) peek.push(c);
    }
    if (!peek.length) return false;
    p.hand.splice(i, 1);
    room.discard.push(card);
    room.turnFlags.special = true;
    room.fridge = { playerId: p.id, cards: peek };
    room.step = 'fridge';
    room.lastAction = { type: 'fridge', playerId: p.id, at: Date.now() };
    log(room, `🧊 ${p.name} が冷蔵庫をのぞいています…`, 'info');
    return true;
  }
  return false;
}

function fridgePick(room, p, cardId) {
  if (room.step !== 'fridge' || !room.fridge || room.fridge.playerId !== p.id) return false;
  const k = room.fridge.cards.findIndex((c) => c.id === cardId);
  if (k < 0) return false;
  const [picked] = room.fridge.cards.splice(k, 1);
  p.hand.push(picked);
  room.deck.unshift(...room.fridge.cards); // 残りは山札の底へ
  room.fridge = null;
  room.step = 'turn';
  log(room, `🧊 ${p.name} は冷蔵庫から1枚とりました。`, 'info');
  return true;
}

function finishBento(room) {
  const b = room.bento;
  b.result = scoreBento(b.cards, b.odai);
  room.history.push({
    no: room.bentoNo,
    cards: b.cards,
    odai: { title: b.odai.title, text: b.odai.text },
    result: b.result,
  });
  log(room, `🍱 ${room.bentoNo}つめ完成！ ${b.result.total}点${b.result.perfect ? '（魔法の比率3:2:1！）' : ''}`, 'system');
  room.step = 'result';
  room.actorId = null;
  setTimer(room, RESULT_SECONDS * 1000, () => advanceFromResult(room), true);
  broadcast(room);
}

function advanceFromResult(room) {
  if (room.step !== 'result') return;
  room.discard.push(...room.bento.cards.map(({ by, ...c }) => c));
  if (room.bentoNo >= BENTO_COUNT) return endGame(room);
  startBento(room);
}

function endGame(room) {
  clearTimer(room);
  const total = room.history.reduce((s, h) => s + h.result.total, 0);
  const perfects = room.history.filter((h) => h.result.perfect).length;
  room.final = { total, max: BENTO_COUNT * 100, perfects, ...titleFor(total) };
  room.phase = 'ended';
  room.step = null;
  room.actorId = null;
  log(room, `ゲーム終了！ チーム合計 ${total}点 — ${room.final.emoji} ${room.final.title}`, 'system');
  broadcast(room);
}

// ------------------------------------------------------------
// CPU（と時間切れ・切断した人の代打ち）
// ------------------------------------------------------------

/** 今のお弁当にこの食材を入れたときの良さ。100以上＝入れたい */
function cardValue(room, card) {
  if (card.special) return card.special === 'snack' ? 40 : 60;
  const b = room.bento;
  if (!canPlace(room, card)) return -50;
  const n = countAttrs(b.cards);
  const need = TARGET[card.attr] - n[card.attr];
  let v = need >= sizeOf(card) ? 100 + need * 5 : 0;
  if (card.junk) v -= 45;
  v += (card.yum || 0) * 4;
  const colors = new Set(b.cards.map((c) => c.color));
  if (!colors.has(card.color)) v += 10;
  if (b.odai.check([...b.cards, card]) && !b.odai.check(b.cards)) v += 12;
  if (b.odai.key === 'unique' && b.cards.some((c) => c.key === card.key)) v -= 15;
  if (b.odai.key === 'chairo' && card.color === 'brown' && b.cards.some((c) => c.color === 'brown')) v -= 15;
  return v;
}

function bestFridgeCard(room) {
  return room.fridge.cards.slice().sort((a, z) => cardValue(room, z) - cardValue(room, a))[0];
}

/** お弁当箱の中で、いちばん取り出したい食材（比率オーバー・揚げ物） */
function worstInBox(room) {
  const b = room.bento;
  const n = countAttrs(b.cards);
  let worst = null;
  let wv = 0;
  for (const c of b.cards) {
    let v = 0;
    if (n[c.attr] > TARGET[c.attr]) v += 10;
    if (c.junk) v += 6;
    if (v > wv) { wv = v; worst = c; }
  }
  return worst;
}

function cpuUseSpecials(room, p) {
  const b = room.bento;
  const sp = (kind) => p.hand.find((c) => c.special === kind);
  const shop = sp('shopping');
  if (shop && room.deck.length + room.discard.length > 0) return doSpecial(room, p, shop.id);
  const fridge = sp('fridge');
  if (fridge && doSpecial(room, p, fridge.id)) {
    fridgePick(room, p, bestFridgeCard(room).id);
    return true;
  }
  const snack = sp('snack');
  if (snack) {
    const worst = worstInBox(room);
    const emptyAfter = SLOTS - usedSlots(b.cards) + (worst ? sizeOf(worst) : 0);
    if (worst && b.turnsLeft >= emptyAfter) return doSpecial(room, p, snack.id, worst.id);
  }
  return false;
}

/** おすそわけ: 「ちょうだい」と言っている仲間を優先。たまに次の人へ良い札を回す */
function cpuMaybeGift(room, p, keepId) {
  const mates = teammates(room, p).filter((q) => q.hand.length < HAND_MAX);
  if (!mates.length) return;
  const useful = p.hand
    .filter((c) => c.id !== keepId && !c.special && cardValue(room, c) >= 100)
    .sort((a, z) => cardValue(room, z) - cardValue(room, a));
  if (!useful.length) return;
  const asking = mates.find((q) => freshStamp(q, ['help', 'nofiber']));
  if (asking) {
    const want = asking.stamp.key === 'nofiber' ? useful.find((c) => c.attr === 'fiber') : useful[0];
    if (want) return doGift(room, p, want.id, asking.id);
  }
  const idx = room.order.indexOf(p.id);
  const next = room.players.get(room.order[(idx + 1) % room.order.length]);
  if (next && next.hand.length < HAND_MAX && Math.random() < 0.3) doGift(room, p, useful[0].id, next.id);
}

function cpuTakeTurn(room, p) {
  if (!p || room.actorId !== p.id) return;
  if (room.step === 'fridge') fridgePick(room, p, bestFridgeCard(room).id);
  if (room.step !== 'turn') return;
  if (!room.turnFlags.special) cpuUseSpecials(room, p);

  const b = room.bento;
  const empty = SLOTS - usedSlots(b.cards);
  const mustPlace = empty >= b.turnsLeft; // もう交換している余裕がない
  const ranked = p.hand.map((c) => ({ c, v: cardValue(room, c) })).sort((a, z) => z.v - a.v);
  const placeable = ranked.filter((r) => canPlace(room, r.c));
  const canSwap = room.deck.length + room.discard.length > 0;
  const worst = ranked[ranked.length - 1];
  const best = placeable[0];

  let choice;
  if (!best) choice = worst ? { type: 'swap', id: worst.c.id } : null;
  else if (best.v >= 100 || mustPlace || !canSwap) {
    if (best.v <= 0 && !mustPlace && canSwap) choice = { type: 'swap', id: worst.c.id };
    else choice = { type: 'place', id: best.c.id };
  } else if (best.v >= 55 && Math.random() < 0.4) choice = { type: 'place', id: best.c.id };
  else choice = { type: 'swap', id: worst.c.id };

  if (!room.turnFlags.gifted) cpuMaybeGift(room, p, choice && choice.id);
  if (!choice || !p.hand.some((c) => c.id === choice.id)) return endTurn(room, p);
  if (choice.type === 'place') doPlace(room, p, choice.id);
  else doSwap(room, p, choice.id);
}

function cpuStampAtStart(room, p) {
  const n = countAttrs(p.hand.filter((c) => !c.junk && !c.special));
  let key;
  if (n.fiber === 0) key = 'nofiber';
  else key = ATTRS.slice().sort((a, z) => n[z] / TARGET[z] - n[a] / TARGET[a])[0];
  p.stamp = { key, text: STAMPS[key], at: Date.now() };
}

function addCpu(room) {
  const used = [...room.players.values()].map((p) => p.name);
  const name = CPU_NAMES.find((n) => !used.includes(n)) || `CPU${room.players.size + 1}`;
  const id = `cpu-${Math.random().toString(36).slice(2, 9)}`;
  room.players.set(id, newPlayer({ id, name, isCpu: true }));
  return id;
}

// ------------------------------------------------------------
// 通信
// ------------------------------------------------------------

function leaveRoom(room, socketId) {
  const p = room.players.get(socketId);
  if (!p) return;
  if (room.phase === 'lobby') {
    room.players.delete(socketId);
  } else {
    p.connected = false;
    p.auto = true;
    log(room, `${p.name} の通信が切れました。以降はおまかせで進みます。`, 'system');
    if (room.actorId === socketId && (room.step === 'turn' || room.step === 'fridge')) {
      setTimer(room, 800, () => cpuTakeTurn(room, p), false);
    }
  }
  if (room.hostId === socketId) {
    const next = [...room.players.values()].find((q) => !q.isCpu && q.connected);
    if (next) room.hostId = next.id;
  }
  if (!humansConnected(room)) {
    clearTimer(room);
    rooms.delete(room.code);
    return;
  }
  broadcast(room);
}

function onConnection(socket) {
  const roomOf = () => rooms.get(socket.data.roomCode);
  const on = (ev, fn) => socket.on(ev, (payload) => guard(ev, () => fn(payload || {})));

  on('createRoom', ({ name }) => {
    const clean = (name || '').trim().slice(0, 12) || 'ホスト';
    const room = createRoom(socket.id, clean);
    socket.join(room.code);
    socket.data.roomCode = room.code;
    socket.emit('joined', { code: room.code, selfId: socket.id });
    broadcast(room);
  });

  on('joinRoom', ({ code, name }) => {
    const room = rooms.get((code || '').trim().toUpperCase());
    if (!room) return socket.emit('errorMsg', 'その部屋コードは見つかりませんでした。');
    if (room.phase !== 'lobby') return socket.emit('errorMsg', 'このゲームはすでに始まっています。');
    if (room.players.size >= TEAM_SIZE) return socket.emit('errorMsg', 'この部屋は満員です（3人まで）。');
    const clean = (name || '').trim().slice(0, 12) || 'プレイヤー';
    room.players.set(socket.id, newPlayer({ id: socket.id, name: clean }));
    socket.join(room.code);
    socket.data.roomCode = room.code;
    socket.emit('joined', { code: room.code, selfId: socket.id });
    broadcast(room);
  });

  on('startGame', () => {
    const room = roomOf();
    if (!room || room.hostId !== socket.id || room.phase === 'playing') return;
    startGame(room);
  });

  on('act', ({ type, cardId, toId, targetId }) => {
    const room = roomOf();
    if (!room || room.phase !== 'playing') return;
    if (room.actorId !== socket.id) return;
    const p = room.players.get(socket.id);
    if (room.step === 'fridge') {
      if (type === 'fridgePick' && fridgePick(room, p, cardId)) {
        armHumanTimer(room, p);
        broadcast(room);
      }
      return;
    }
    if (room.step !== 'turn') return;
    if (type === 'place') {
      if (!doPlace(room, p, cardId)) socket.emit('errorMsg', 'お弁当箱に入りません（大盛りは2マス空きが必要です）。');
    } else if (type === 'swap') doSwap(room, p, cardId);
    else if (type === 'gift') {
      if (doGift(room, p, cardId, toId)) { armHumanTimer(room, p); broadcast(room); }
      else socket.emit('errorMsg', 'おすそわけできませんでした（1手番に1回・相手の手札は6枚まで）。');
    } else if (type === 'special') {
      if (doSpecial(room, p, cardId, targetId)) { armHumanTimer(room, p); broadcast(room); }
      else socket.emit('errorMsg', '特別カードは1手番に1枚までです。');
    }
  });

  on('stamp', ({ key }) => {
    const room = roomOf();
    if (!room || !STAMPS[key]) return;
    const p = room.players.get(socket.id);
    if (!p) return;
    if (p.stamp && Date.now() - p.stamp.at < 1200) return; // 連打よけ
    p.stamp = { key, text: STAMPS[key], at: Date.now() };
    broadcast(room);
  });

  on('next', () => {
    const room = roomOf();
    if (!room || room.step !== 'result' || room.hostId !== socket.id) return;
    clearTimer(room);
    advanceFromResult(room);
  });

  on('playAgain', () => {
    const room = roomOf();
    if (!room || room.hostId !== socket.id || room.phase !== 'ended') return;
    for (const [id, p] of room.players) if (p.isCpu || !p.connected) room.players.delete(id);
    room.phase = 'lobby';
    room.order = [];
    room.bento = null;
    room.history = [];
    room.final = null;
    room.log = [];
    broadcast(room);
  });

  on('leaveRoom', () => {
    const room = roomOf();
    if (!room) return;
    socket.leave(room.code);
    socket.data.roomCode = null;
    leaveRoom(room, socket.id);
  });

  on('disconnect', () => {
    const room = roomOf();
    if (!room) return;
    leaveRoom(room, socket.id);
  });
}

module.exports = function register({ nsp }) {
  io = nsp;
  io.on('connection', onConnection);
};

// シミュレーター用（tools/bento-sim.js）
module.exports._internals = {
  scoreBento, countAttrs, TARGET, cardValue, createRoom, startGame, cpuTakeTurn, advanceFromResult, clearTimer, rooms,
  doSpecial, fridgePick, doPlace, doGift,
};
