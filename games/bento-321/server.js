// ============================================================
// 3:2:1 お弁当箱ゲーム — サーバーロジック
//   書籍『魔法の比率は3:2:1 お弁当箱ダイエット』の考え方をもとにしたゲーム。
//   お弁当箱(6マス)に 食物繊維3：炭水化物2：たんぱく質1 を詰める。
//
//   モード
//     coop   : 3人協力。カードに属性が見えている
//     battle : 3人×2チーム対戦。属性は隠れていて、置くときに自分で「宣言」する。
//              両チームが詰め終わったら、相手のお弁当に「ダウト」をつけ合う
//
//   1手番の流れ:
//     (手番を使わずに) おすそわけ1回・特別カード1枚まで
//     → 入れる か こうかん（ここで手番が終わる）
//   対戦では2チームの手番を交互にまわす。
//
//   進行はすべてサーバー側。手札は本人にだけ、対戦中の本当の属性は答え合わせまで送らない。
//   通信は Socket.io のネームスペース `/games/bento-321`。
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
const CHECK_SECONDS = 75;
const RESULT_SECONDS = 30;
const STAMP_MS = 8000;
const DOUBT_HIT = 10; // ダウト成功（相手の宣言がまちがい）
const DOUBT_MISS = 5; // ダウト失敗 → 相手チームに

const TEAM_INFO = [
  { name: 'うめぼしチーム', emoji: '🔴' },
  { name: 'のりたまチーム', emoji: '🟡' },
];
const CPU_NAMES = ['モグ', 'サクラ', 'タロウ', 'ハナ', 'ゴン', 'ミミ'];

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

const MARK = { fiber: '🥦', carb: '🍚', protein: '🍗' };
const ANAME = { fiber: '食物繊維', carb: '炭水化物', protein: 'たんぱく質' };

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
const isBattle = (room) => room.mode === 'battle';
const teamCount = (room) => (isBattle(room) ? 2 : 1);
const maxPlayers = (room) => teamCount(room) * TEAM_SIZE;

function newPid() {
  return `p-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * id は部屋の中でずっと変わらない番号。socketId は通信が切れてつなぎ直すと変わる。
 * key は「つなぎ直したときに同じ席へ戻る」ための合言葉（本人にだけ渡す）。
 */
function newPlayer({ id, name, isCpu = false, team = 0, socketId = null }) {
  return {
    id, name, isCpu, auto: isCpu, connected: true, hand: [], stamp: null, team, beliefs: null,
    socketId, key: isCpu ? null : Math.random().toString(36).slice(2, 14), goneTimer: null,
  };
}

function createRoom(hostId, hostName) {
  const room = {
    code: makeRoomCode(),
    hostId,
    mode: 'coop',
    players: new Map(),
    teams: [],
    seq: [],
    seqIdx: 0,
    phase: 'lobby', // lobby / playing / ended
    step: null, // turn / fridge / check / result
    actorId: null,
    turnFlags: { gifted: false, special: false },
    fridge: null,
    deck: [],
    discard: [],
    bentoNo: 0,
    odai: null,
    odaiList: [],
    tip: '',
    history: [],
    log: [],
    timer: null,
    onTimeout: null,
    deadline: null,
    lastAction: null,
    final: null,
  };
  room.players.set(hostId, newPlayer({ id: hostId, name: hostName }));
  rooms.set(room.code, room);
  return room;
}

function log(room, text, kind = 'info') {
  room.log.push({ text, kind, at: Date.now() });
  if (room.log.length > 50) room.log.shift();
}

function humansConnected(room) {
  return [...room.players.values()].some((p) => !p.isCpu && p.connected);
}

function membersOf(room, t) {
  return [...room.players.values()].filter((p) => p.team === t);
}

function teamOf(room, p) {
  return room.teams[p.team];
}

function teamLabel(room, t) {
  return isBattle(room) ? `${TEAM_INFO[t].emoji}${TEAM_INFO[t].name}` : '';
}

// ------------------------------------------------------------
// 属性の見え方
// ------------------------------------------------------------

/** その人が「この食材は○○だ」と思っている属性。CPUは引っかけ食材を半々で思いこむ */
function beliefAttr(room, p, card) {
  if (!card.attr) return null;
  if (!isBattle(room)) return card.attr;
  if (p && p.beliefs && p.beliefs[card.key]) return p.beliefs[card.key];
  if (p && !p.isCpu && card.looks) return card.looks; // 人の時間切れ代打ちは「見た目どおり」
  return card.attr;
}

/** チームから見たお弁当箱の中身の属性（対戦中は宣言したもの） */
const shownAttr = (c) => c.decl || c.attr;

function declCounts(cards) {
  const n = { fiber: 0, carb: 0, protein: 0 };
  for (const c of cards) n[shownAttr(c)] += sizeOf(c);
  return n;
}

function countAttrs(cards) {
  const n = { fiber: 0, carb: 0, protein: 0 };
  for (const c of cards) if (c.attr) n[c.attr] += sizeOf(c);
  return n;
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
// 採点（お弁当1つ100点。本当の属性で数える）
// ------------------------------------------------------------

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
// 状態の送信（人ごとに作る）
// ------------------------------------------------------------

/** 対戦中は、答え合わせまで本当の属性と豆知識を隠す */
function viewCard(room, card, reveal) {
  if (!card) return card;
  if (!isBattle(room) || reveal || card.special) return card;
  const { attr, trivia, looks, ...rest } = card;
  return rest;
}

function publicPlayer(p) {
  return {
    id: p.id,
    name: p.name,
    team: p.team,
    isCpu: p.isCpu,
    auto: p.auto,
    connected: p.connected,
    handCount: p.hand.length,
    stamp: p.stamp && Date.now() - p.stamp.at < STAMP_MS ? p.stamp : null,
  };
}

function stateFor(room, viewer) {
  const reveal = room.step === 'result';
  const myTeam = viewer ? viewer.team : 0;
  const order = room.seq.length ? room.seq : [...room.players.keys()];
  return {
    code: room.code,
    hostId: room.hostId,
    mode: room.mode,
    phase: room.phase,
    step: room.step,
    actorId: room.actorId,
    deadline: room.deadline,
    turnFlags: room.turnFlags,
    myTeam,
    teamInfo: TEAM_INFO,
    players: order.map((id) => room.players.get(id)).filter(Boolean).map(publicPlayer),
    target: TARGET,
    slots: SLOTS,
    handMax: HAND_MAX,
    bentoNo: room.bentoNo,
    bentoCount: BENTO_COUNT,
    odai: room.odai && { title: room.odai.title, text: room.odai.text },
    tip: room.tip,
    teams: room.teams.map((t) => ({
      idx: t.idx,
      bento: t.bento && {
        cards: t.bento.cards.map((c) => viewCard(room, c, reveal)),
        turnsLeft: t.bento.turnsLeft,
        done: teamDone(t),
        result: reveal ? t.bento.result : null,
        // ダウトは答え合わせまで自分のチームの分だけ見える
        doubts: reveal || t.idx === myTeam ? [...t.bento.doubts] : [],
        checkDone: t.bento.checkDone,
        check: reveal ? t.bento.check : null,
      },
      total: t.total,
    })),
    history: room.history,
    final: room.phase === 'ended' ? room.final : null,
    lastAction: room.lastAction && {
      ...room.lastAction,
      card: viewCard(room, room.lastAction.card, reveal),
    },
    log: room.log.slice(-14),
    stamps: STAMPS,
    hand: viewer ? viewer.hand.map((c) => viewCard(room, c, false)) : [],
    fridge:
      viewer && room.step === 'fridge' && room.fridge && room.fridge.playerId === viewer.id
        ? room.fridge.cards.map((c) => viewCard(room, c, false))
        : null,
  };
}

function broadcast(room) {
  for (const p of room.players.values()) {
    if (p.isCpu || !p.connected) continue;
    if (p.socketId) io.to(p.socketId).emit('state', stateFor(room, p));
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
    cpuTakeTurn(room, p);
  }, true);
}

// ------------------------------------------------------------
// 進行
// ------------------------------------------------------------

function teamDone(t) {
  return !t.bento || usedSlots(t.bento.cards) >= SLOTS || t.bento.turnsLeft <= 0;
}

function startGame(room) {
  const T = teamCount(room);
  for (let t = 0; t < T; t++) {
    while (membersOf(room, t).length < TEAM_SIZE) addCpu(room, t);
  }
  room.teams = [];
  for (let t = 0; t < T; t++) {
    room.teams.push({ idx: t, order: shuffle(membersOf(room, t).map((p) => p.id)), bento: null, total: 0 });
  }
  // 手番の順番: 対戦では2チームを交互に
  room.seq = [];
  for (let i = 0; i < TEAM_SIZE; i++) for (const t of room.teams) room.seq.push(t.order[i]);
  room.deck = shuffle(C.buildDeck());
  room.discard = [];
  room.history = [];
  room.log = [];
  room.final = null;
  room.bentoNo = 0;
  room.odaiList = shuffle(C.ODAI).slice(0, BENTO_COUNT);
  const traps = C.FOODS.filter((f) => f.looks);
  for (const p of room.players.values()) {
    p.hand = [];
    p.stamp = null;
    p.beliefs = null;
    if (p.isCpu && isBattle(room)) {
      p.beliefs = {};
      for (const f of traps) if (Math.random() < 0.5) p.beliefs[f.key] = f.looks;
    }
    refill(room, p);
  }
  room.phase = 'playing';
  if (isBattle(room)) {
    log(room, `チーム対戦スタート！ ${teamLabel(room, 0)} vs ${teamLabel(room, 1)}`, 'system');
    log(room, 'カードの属性はかくれています。入れるときに「🥦🍚🍗のどれか」を宣言しよう。', 'system');
  } else {
    log(room, 'お弁当づくり、スタート！ 3つのお弁当を3:2:1で詰めよう。', 'system');
  }
  startBento(room);
}

function startBento(room) {
  room.bentoNo++;
  room.odai = room.odaiList[room.bentoNo - 1];
  room.tip = TIPS[Math.floor(Math.random() * TIPS.length)];
  for (const t of room.teams) {
    t.bento = { cards: [], turnsLeft: TURNS_PER_BENTO, result: null, doubts: new Set(), checkDone: false, check: null };
  }
  room.lastAction = null;
  for (const p of room.players.values()) p.stamp = null;
  log(room, `🍱 ${room.bentoNo}つめのお弁当。お題は「${room.odai.title}」— ${room.odai.text}`, 'system');
  room.seqIdx = ((room.bentoNo - 1) * teamCount(room)) % room.seq.length;
  for (const p of room.players.values()) if (p.isCpu) cpuStampAtStart(room, p);
  startTurn(room);
}

function startTurn(room) {
  let p = null;
  for (let k = 0; k < room.seq.length; k++) {
    const cand = room.players.get(room.seq[room.seqIdx % room.seq.length]);
    if (cand && !teamDone(teamOf(room, cand))) { p = cand; break; }
    room.seqIdx++;
  }
  if (!p) return finishRound(room);
  room.step = 'turn';
  room.actorId = p.id;
  room.turnFlags = { gifted: false, special: false };
  room.fridge = null;
  if (p.auto) {
    setTimer(room, 1200 + Math.random() * 800, () => cpuTakeTurn(room, p), false);
  } else {
    armHumanTimer(room, p);
  }
  broadcast(room);
}

function endTurn(room, p) {
  refill(room, p);
  teamOf(room, p).bento.turnsLeft--;
  room.seqIdx++;
  startTurn(room);
}

function canPlace(bento, card) {
  return !!card && !card.special && usedSlots(bento.cards) + sizeOf(card) <= SLOTS;
}

function doPlace(room, p, cardId, decl) {
  const b = teamOf(room, p).bento;
  const i = p.hand.findIndex((c) => c.id === cardId);
  if (i < 0 || !canPlace(b, p.hand[i])) return false;
  const card = p.hand[i];
  if (isBattle(room)) {
    if (!ATTRS.includes(decl)) return false;
  } else {
    decl = card.attr;
  }
  p.hand.splice(i, 1);
  b.cards.push({ ...card, decl, by: p.id });
  const over = declCounts(b.cards)[decl] > TARGET[decl];
  room.lastAction = { type: 'place', playerId: p.id, team: p.team, card, decl, over, at: Date.now() };
  const as = isBattle(room) ? `を「${MARK[decl]}${ANAME[decl]}」として` : `（${MARK[decl]}${sizeOf(card) > 1 ? '×2' : ''}）を`;
  log(room, `${teamLabel(room, p.team)}${p.name} が ${card.emoji}${card.name}${as}入れました${over ? '…ちょっと多いかも' : ''}`, over ? 'warn' : 'good');
  if (card.trivia && !isBattle(room)) log(room, `💡 ${card.trivia}`, 'tip');
  endTurn(room, p);
  return true;
}

function doSwap(room, p, cardId) {
  const i = p.hand.findIndex((c) => c.id === cardId);
  if (i < 0) return false;
  const [card] = p.hand.splice(i, 1);
  room.discard.push(card);
  room.lastAction = { type: 'swap', playerId: p.id, team: p.team, card, at: Date.now() };
  log(room, `${teamLabel(room, p.team)}${p.name} は ${card.emoji}${card.name} を手ばなして引きなおしました。`, 'info');
  endTurn(room, p);
  return true;
}

/** おすそわけ: 手番を使わずに、同じチームの仲間へ1枚（1手番に1回） */
function doGift(room, p, cardId, toId) {
  if (room.turnFlags.gifted || room.step !== 'turn') return false;
  const to = room.players.get(toId);
  if (!to || to.id === p.id || to.team !== p.team || to.hand.length >= HAND_MAX) return false;
  const i = p.hand.findIndex((c) => c.id === cardId);
  if (i < 0) return false;
  const [card] = p.hand.splice(i, 1);
  to.hand.push(card);
  room.turnFlags.gifted = true;
  room.lastAction = { type: 'gift', playerId: p.id, team: p.team, toId: to.id, card, at: Date.now() };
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
  const b = teamOf(room, p).bento;

  if (card.special === 'snack') {
    const k = b.cards.findIndex((c) => c.id === targetId);
    if (k < 0) return false;
    p.hand.splice(i, 1);
    const [eaten] = b.cards.splice(k, 1);
    const { decl, by, ...plain } = eaten;
    room.discard.push(card, plain);
    room.turnFlags.special = true;
    room.lastAction = { type: 'snack', playerId: p.id, team: p.team, card: plain, at: Date.now() };
    log(room, `😋 ${p.name} が ${eaten.emoji}${eaten.name} をつまみ食い！ マスが1つ空きました。`, 'good');
    return true;
  }

  if (card.special === 'shopping') {
    p.hand.splice(i, 1);
    room.discard.push(card);
    room.turnFlags.special = true;
    let got = 0;
    for (const q of membersOf(room, p.team)) {
      if (q.hand.length >= HAND_MAX) continue;
      const c = drawOne(room);
      if (c) { q.hand.push(c); got++; }
    }
    room.lastAction = { type: 'shopping', playerId: p.id, team: p.team, at: Date.now() };
    log(room, `🛒 ${p.name} の買い出しで、チームの${got}人が1枚ずつ引きました。`, 'good');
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
    room.lastAction = { type: 'fridge', playerId: p.id, team: p.team, at: Date.now() };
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

// ------------------------------------------------------------
// お弁当の完成 → (対戦なら)ダウト → 答え合わせ
// ------------------------------------------------------------

function finishRound(room) {
  room.actorId = null;
  room.fridge = null;
  if (!isBattle(room)) return reveal(room);
  room.step = 'check';
  log(room, '🔍 両チーム完成！ 相手のお弁当で、宣言がまちがっていそうな食材に「ダウト」をつけよう。', 'system');
  for (const t of room.teams) {
    const opp = room.teams[1 - t.idx];
    // CPUの仲間は、自分が思う属性とちがう宣言に先に印をつけておく（人が変えてもいい）
    const cpu = membersOf(room, t.idx).find((p) => p.isCpu);
    if (cpu) {
      for (const c of opp.bento.cards) {
        if (beliefAttr(room, cpu, c) !== c.decl) t.bento.doubts.add(c.id);
      }
    }
    const humans = membersOf(room, t.idx).filter((p) => !p.isCpu && p.connected);
    if (!humans.length) t.bento.checkDone = true;
  }
  if (room.teams.every((t) => t.bento.checkDone)) return reveal(room);
  setTimer(room, CHECK_SECONDS * 1000, () => reveal(room), true);
  broadcast(room);
}

function toggleDoubt(room, p, cardId) {
  if (room.step !== 'check') return false;
  const t = teamOf(room, p);
  if (t.bento.checkDone) return false;
  const opp = room.teams[1 - t.idx];
  if (!opp.bento.cards.some((c) => c.id === cardId)) return false;
  if (t.bento.doubts.has(cardId)) t.bento.doubts.delete(cardId);
  else t.bento.doubts.add(cardId);
  return true;
}

function submitCheck(room, p) {
  if (room.step !== 'check') return;
  const t = teamOf(room, p);
  if (t.bento.checkDone) return;
  t.bento.checkDone = true;
  log(room, `${teamLabel(room, t.idx)} がダウトを決めました（${t.bento.doubts.size}つ）。`, 'info');
  if (room.teams.every((x) => x.bento.checkDone)) return reveal(room);
  broadcast(room);
}

function reveal(room) {
  clearTimer(room);
  const round = { no: room.bentoNo, odai: { title: room.odai.title, text: room.odai.text }, teams: [] };
  for (const t of room.teams) {
    t.bento.result = scoreBento(t.bento.cards, room.odai);
    t.bento.check = { hits: [], misses: [], escaped: [], gain: 0, defense: 0 };
  }
  if (isBattle(room)) {
    for (const t of room.teams) {
      const opp = room.teams[1 - t.idx];
      for (const c of opp.bento.cards) {
        const wrong = c.decl !== c.attr;
        const doubted = t.bento.doubts.has(c.id);
        if (doubted && wrong) { t.bento.check.hits.push(c.id); t.bento.check.gain += DOUBT_HIT; }
        else if (doubted && !wrong) { t.bento.check.misses.push(c.id); opp.bento.check.defense += DOUBT_MISS; }
        else if (!doubted && wrong) t.bento.check.escaped.push(c.id);
      }
    }
  }
  for (const t of room.teams) {
    const r = t.bento.result;
    const pts = r.total + t.bento.check.gain + t.bento.check.defense;
    t.bento.roundPts = pts;
    t.total += pts;
    round.teams.push({
      idx: t.idx,
      cards: t.bento.cards,
      result: r,
      check: t.bento.check,
      doubts: [...t.bento.doubts],
      roundPts: pts,
    });
    const label = isBattle(room) ? `${teamLabel(room, t.idx)} ` : '';
    log(room, `🍱 ${label}${room.bentoNo}つめ ${pts}点${r.perfect ? '（魔法の比率3:2:1！）' : ''}`, 'system');
  }
  room.history.push(round);
  room.step = 'result';
  room.actorId = null;
  setTimer(room, RESULT_SECONDS * 1000, () => advanceFromResult(room), true);
  broadcast(room);
}

function advanceFromResult(room) {
  if (room.step !== 'result') return;
  for (const t of room.teams) room.discard.push(...t.bento.cards.map(({ by, decl, ...c }) => c));
  if (room.bentoNo >= BENTO_COUNT) return endGame(room);
  startBento(room);
}

function endGame(room) {
  clearTimer(room);
  const perfects = room.history.reduce((s, r) => s + r.teams.filter((t) => t.result.perfect).length, 0);
  if (isBattle(room)) {
    const [a, b] = room.teams.map((t) => t.total);
    const winner = a === b ? -1 : a > b ? 0 : 1;
    room.final = { mode: 'battle', totals: [a, b], winner, perfects };
    log(room, winner < 0 ? `引き分け！ ${a}点 対 ${b}点` : `🏆 ${teamLabel(room, winner)} の勝ち！ ${a}点 対 ${b}点`, 'system');
  } else {
    const total = room.teams[0].total;
    room.final = { mode: 'coop', total, max: BENTO_COUNT * 100, perfects, ...titleFor(total) };
    log(room, `ゲーム終了！ チーム合計 ${total}点 — ${room.final.emoji} ${room.final.title}`, 'system');
  }
  room.phase = 'ended';
  room.step = null;
  room.actorId = null;
  broadcast(room);
}

// ------------------------------------------------------------
// CPU（と時間切れ・切断した人の代打ち）
// ------------------------------------------------------------

/** 今のお弁当にこの食材を入れたときの良さ（その人が思う属性で考える）。100以上＝入れたい */
function cardValue(room, p, card) {
  if (card.special) return card.special === 'snack' ? 40 : 60;
  const b = teamOf(room, p).bento;
  if (!canPlace(b, card)) return -50;
  const attr = beliefAttr(room, p, card);
  const n = declCounts(b.cards);
  const need = TARGET[attr] - n[attr];
  let v = need >= sizeOf(card) ? 100 + need * 5 : 0;
  if (card.junk) v -= 45;
  v += (card.yum || 0) * 4;
  const colors = new Set(b.cards.map((c) => c.color));
  if (!colors.has(card.color)) v += 10;
  const odai = room.odai;
  if (odai.check([...b.cards, card]) && !odai.check(b.cards)) v += 12;
  if (odai.key === 'unique' && b.cards.some((c) => c.key === card.key)) v -= 15;
  if (odai.key === 'chairo' && card.color === 'brown' && b.cards.some((c) => c.color === 'brown')) v -= 15;
  return v;
}

function bestFridgeCard(room, p) {
  return room.fridge.cards.slice().sort((a, z) => cardValue(room, p, z) - cardValue(room, p, a))[0];
}

/** お弁当箱の中で、いちばん取り出したい食材（比率オーバー・揚げ物） */
function worstInBox(b) {
  const n = declCounts(b.cards);
  let worst = null;
  let wv = 0;
  for (const c of b.cards) {
    let v = 0;
    if (n[shownAttr(c)] > TARGET[shownAttr(c)]) v += 10;
    if (c.junk) v += 6;
    if (v > wv) { wv = v; worst = c; }
  }
  return worst;
}

function cpuUseSpecials(room, p) {
  const b = teamOf(room, p).bento;
  const sp = (kind) => p.hand.find((c) => c.special === kind);
  const shop = sp('shopping');
  if (shop && room.deck.length + room.discard.length > 0) return doSpecial(room, p, shop.id);
  const fridge = sp('fridge');
  if (fridge && doSpecial(room, p, fridge.id)) {
    fridgePick(room, p, bestFridgeCard(room, p).id);
    return true;
  }
  const snack = sp('snack');
  if (snack) {
    const worst = worstInBox(b);
    const emptyAfter = SLOTS - usedSlots(b.cards) + (worst ? sizeOf(worst) : 0);
    if (worst && b.turnsLeft >= emptyAfter) return doSpecial(room, p, snack.id, worst.id);
  }
  return false;
}

/** おすそわけ: 「ちょうだい」と言っている仲間を優先。たまに次の仲間へ良い札を回す */
function cpuMaybeGift(room, p, keepId) {
  const mates = membersOf(room, p.team).filter((q) => q.id !== p.id && q.hand.length < HAND_MAX);
  if (!mates.length) return;
  const useful = p.hand
    .filter((c) => c.id !== keepId && !c.special && cardValue(room, p, c) >= 100)
    .sort((a, z) => cardValue(room, p, z) - cardValue(room, p, a));
  if (!useful.length) return;
  const asking = mates.find((q) => freshStamp(q, ['help', 'nofiber']));
  if (asking) {
    const want = asking.stamp.key === 'nofiber' ? useful.find((c) => beliefAttr(room, p, c) === 'fiber') : useful[0];
    if (want) return doGift(room, p, want.id, asking.id);
  }
  if (Math.random() < 0.3) doGift(room, p, useful[0].id, mates[Math.floor(Math.random() * mates.length)].id);
}

function cpuTakeTurn(room, p) {
  if (!p || room.actorId !== p.id) return;
  if (room.step === 'fridge') fridgePick(room, p, bestFridgeCard(room, p).id);
  if (room.step !== 'turn') return;
  if (!room.turnFlags.special) cpuUseSpecials(room, p);

  const b = teamOf(room, p).bento;
  const empty = SLOTS - usedSlots(b.cards);
  const mustPlace = empty >= b.turnsLeft; // もう交換している余裕がない
  const ranked = p.hand.map((c) => ({ c, v: cardValue(room, p, c) })).sort((a, z) => z.v - a.v);
  const placeable = ranked.filter((r) => canPlace(b, r.c));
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
  if (choice.type === 'place') {
    const card = p.hand.find((c) => c.id === choice.id);
    doPlace(room, p, choice.id, beliefAttr(room, p, card));
  } else doSwap(room, p, choice.id);
}

function cpuStampAtStart(room, p) {
  const n = { fiber: 0, carb: 0, protein: 0 };
  for (const c of p.hand) if (!c.junk && !c.special) n[beliefAttr(room, p, c)]++;
  let key;
  if (n.fiber === 0) key = 'nofiber';
  else key = ATTRS.slice().sort((a, z) => n[z] / TARGET[z] - n[a] / TARGET[a])[0];
  p.stamp = { key, text: STAMPS[key], at: Date.now() };
}

function addCpu(room, team = 0) {
  const used = [...room.players.values()].map((p) => p.name);
  const name = CPU_NAMES.find((n) => !used.includes(n)) || `CPU${room.players.size + 1}`;
  const id = `cpu-${Math.random().toString(36).slice(2, 9)}`;
  room.players.set(id, newPlayer({ id, name, isCpu: true, team }));
  return id;
}

// ------------------------------------------------------------
// ロビー
// ------------------------------------------------------------

function pickTeam(room) {
  if (!isBattle(room)) return 0;
  const a = membersOf(room, 0).length;
  const b = membersOf(room, 1).length;
  return a <= b ? 0 : 1;
}

function setMode(room, mode) {
  if (mode === room.mode) return null;
  const humans = [...room.players.values()];
  if (mode === 'coop' && humans.length > TEAM_SIZE) return '協力モードは3人までです。人数を減らしてから切りかえてください。';
  room.mode = mode;
  // チームを組みなおす（入った順に交互）
  humans.forEach((p, i) => { p.team = mode === 'battle' ? i % 2 : 0; });
  return null;
}

function switchTeam(room, p) {
  if (!isBattle(room) || room.phase !== 'lobby') return false;
  const to = 1 - p.team;
  if (membersOf(room, to).length >= TEAM_SIZE) return false;
  p.team = to;
  return true;
}

// ------------------------------------------------------------
// 通信
// ------------------------------------------------------------

/**
 * 部屋から抜ける。explicit=false（通信が切れただけ）のときは、すぐには消さずに
 * つなぎ直しを待つ。ゲーム中はその人の手番をおまかせで進める。
 */
function leaveRoom(room, pid, explicit) {
  const p = room.players.get(pid);
  if (!p) return;
  p.connected = false;
  p.socketId = null;
  if (room.phase === 'lobby') {
    if (explicit) room.players.delete(pid);
    else {
      clearTimeout(p.goneTimer);
      p.goneTimer = setTimeout(() => guard('lobbyGone', () => {
        if (!p.connected && room.phase === 'lobby') { room.players.delete(pid); reassignHost(room); broadcast(room); }
      }), 20000);
    }
  } else {
    p.auto = true;
    log(room, `${p.name} の通信が切れました。もどるまでおまかせで進みます。`, 'system');
    if (room.actorId === pid && (room.step === 'turn' || room.step === 'fridge')) {
      setTimer(room, 800, () => cpuTakeTurn(room, p), false);
    }
    if (room.step === 'check') {
      const t = teamOf(room, p);
      if (!membersOf(room, t.idx).some((q) => !q.isCpu && q.connected)) submitCheck(room, p);
    }
  }
  reassignHost(room);
  if (!humansConnected(room)) {
    // 全員いなくなっても、しばらくは部屋を残しておく（つなぎ直し待ち）
    clearTimeout(room.cleanup);
    room.cleanup = setTimeout(() => {
      if (!humansConnected(room)) { clearTimer(room); rooms.delete(room.code); }
    }, 90000);
    return;
  }
  broadcast(room);
}

function reassignHost(room) {
  const host = room.players.get(room.hostId);
  if (host && host.connected) return;
  const next = [...room.players.values()].find((q) => !q.isCpu && q.connected);
  if (next) room.hostId = next.id;
}

function rejoin(room, p, socket) {
  clearTimeout(p.goneTimer);
  clearTimeout(room.cleanup);
  p.connected = true;
  p.auto = false;
  p.socketId = socket.id;
  socket.join(room.code);
  socket.data.roomCode = room.code;
  socket.data.pid = p.id;
  socket.emit('joined', { code: room.code, selfId: p.id, key: p.key });
  if (room.phase === 'playing') {
    log(room, `${p.name} がもどってきました。`, 'system');
    if (room.actorId === p.id && (room.step === 'turn' || room.step === 'fridge')) armHumanTimer(room, p);
  }
  reassignHost(room);
  broadcast(room);
}

function onConnection(socket) {
  const roomOf = () => rooms.get(socket.data.roomCode);
  const me = () => socket.data.pid;
  const on = (ev, fn) => socket.on(ev, (payload) => guard(ev, () => fn(payload || {})));

  function enter(room, p) {
    p.socketId = socket.id;
    socket.join(room.code);
    socket.data.roomCode = room.code;
    socket.data.pid = p.id;
    socket.emit('joined', { code: room.code, selfId: p.id, key: p.key });
    broadcast(room);
  }

  on('rejoin', ({ code, key }) => {
    const room = rooms.get(String(code || '').toUpperCase());
    const p = room && key && [...room.players.values()].find((q) => q.key === key);
    if (!p) return socket.emit('rejoinFailed');
    rejoin(room, p, socket);
  });

  on('createRoom', ({ name }) => {
    const clean = (name || '').trim().slice(0, 12) || 'ホスト';
    const pid = newPid();
    const room = createRoom(pid, clean);
    enter(room, room.players.get(pid));
  });

  on('joinRoom', ({ code, name }) => {
    const room = rooms.get((code || '').trim().toUpperCase());
    if (!room) return socket.emit('errorMsg', 'その部屋コードは見つかりませんでした。');
    if (room.phase !== 'lobby') return socket.emit('errorMsg', 'このゲームはすでに始まっています。');
    if (room.players.size >= maxPlayers(room)) {
      return socket.emit('errorMsg', `この部屋は満員です（${maxPlayers(room)}人まで）。`);
    }
    const clean = (name || '').trim().slice(0, 12) || 'プレイヤー';
    const p = newPlayer({ id: newPid(), name: clean, team: pickTeam(room) });
    room.players.set(p.id, p);
    enter(room, p);
  });

  on('setMode', ({ mode }) => {
    const room = roomOf();
    if (!room || room.hostId !== me() || room.phase !== 'lobby') return;
    if (mode !== 'coop' && mode !== 'battle') return;
    const err = setMode(room, mode);
    if (err) return socket.emit('errorMsg', err);
    broadcast(room);
  });

  on('switchTeam', () => {
    const room = roomOf();
    if (!room) return;
    const p = room.players.get(me());
    if (!p || !switchTeam(room, p)) return socket.emit('errorMsg', 'そのチームは満員です。');
    broadcast(room);
  });

  on('startGame', () => {
    const room = roomOf();
    if (!room || room.hostId !== me() || room.phase === 'playing') return;
    startGame(room);
  });

  on('act', ({ type, cardId, toId, targetId, decl }) => {
    const room = roomOf();
    if (!room || room.phase !== 'playing') return;
    const p = room.players.get(me());
    if (!p) return;

    // ダウトはチームの誰でも
    if (room.step === 'check') {
      if (type === 'doubt' && toggleDoubt(room, p, cardId)) broadcast(room);
      else if (type === 'checkDone') submitCheck(room, p);
      return;
    }

    if (room.actorId !== me()) return;
    if (room.step === 'fridge') {
      if (type === 'fridgePick' && fridgePick(room, p, cardId)) {
        armHumanTimer(room, p);
        broadcast(room);
      }
      return;
    }
    if (room.step !== 'turn') return;
    if (type === 'place') {
      if (!doPlace(room, p, cardId, decl)) socket.emit('errorMsg', 'お弁当箱に入りません（大盛りは2マス空きが必要です）。');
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
    const p = room.players.get(me());
    if (!p) return;
    if (p.stamp && Date.now() - p.stamp.at < 1200) return; // 連打よけ
    p.stamp = { key, text: STAMPS[key], at: Date.now() };
    broadcast(room);
  });

  on('next', () => {
    const room = roomOf();
    if (!room || room.step !== 'result' || room.hostId !== me()) return;
    clearTimer(room);
    advanceFromResult(room);
  });

  on('playAgain', () => {
    const room = roomOf();
    if (!room || room.hostId !== me() || room.phase !== 'ended') return;
    for (const [id, p] of room.players) if (p.isCpu || !p.connected) room.players.delete(id);
    room.phase = 'lobby';
    room.teams = [];
    room.seq = [];
    room.history = [];
    room.final = null;
    room.log = [];
    broadcast(room);
  });

  on('leaveRoom', () => {
    const room = roomOf();
    if (!room) return;
    socket.leave(room.code);
    const pid = me();
    socket.data.roomCode = null;
    socket.data.pid = null;
    leaveRoom(room, pid, true);
  });

  on('disconnect', () => {
    const room = roomOf();
    if (!room || !me()) return;
    leaveRoom(room, me(), false);
  });
}

module.exports = function register({ nsp }) {
  io = nsp;
  io.on('connection', onConnection);
};

// シミュレーター・テスト用（tools/bento-sim.js）
module.exports._internals = {
  scoreBento, countAttrs, TARGET, createRoom, startGame, cpuTakeTurn, advanceFromResult, clearTimer, rooms,
  doSpecial, fridgePick, doPlace, doGift, setMode, reveal, stateFor,
};
