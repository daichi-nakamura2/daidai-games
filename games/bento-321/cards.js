// ============================================================
// 3:2:1 お弁当箱ゲーム — 食材カードとお題
//   public/ に置かない（山札の中身を先読みされないように）。
//
//   attr  : fiber(食物繊維) / carb(炭水化物) / protein(たんぱく質)
//   color : 彩りの判定に使う色（red/yellow/green/white/brown/black）
//   junk  : 'fried'(揚げ物) / 'sweet'(甘いもの) / 'oily'(油多め) — ヘルシー点が減る
//   yum   : おいしさ(1〜3)。合計が少ないと「お腹ぺこぺこ」
//   size  : 使うマス数（大盛りは2）
//   looks : 見た目でまちがえやすい属性（対戦モードのCPUが半々で思いこむ）
//   tags  : お題の判定用（kinoko, kaiso, whole）
//   trivia: 見た目と属性がずれやすい食材のひとこと
// ============================================================

const FOODS = [
  // ---------- 食物繊維（野菜・きのこ・海藻） ----------
  { key: 'broccoli', name: 'ブロッコリー', emoji: '🥦', attr: 'fiber', color: 'green', n: 2, yum: 1 },
  { key: 'ohitashi', name: 'ほうれん草のおひたし', emoji: '🥬', attr: 'fiber', color: 'green', n: 2, yum: 1 },
  { key: 'tomato', name: 'ミニトマト', emoji: '🍅', attr: 'fiber', color: 'red', n: 2, yum: 2 },
  { key: 'paprika', name: 'パプリカのマリネ', emoji: '🫑', attr: 'fiber', color: 'yellow', n: 2, yum: 1 },
  { key: 'kinpira', name: 'きんぴらごぼう', emoji: '🥕', attr: 'fiber', color: 'brown', n: 2, yum: 2 },
  { key: 'hijiki', name: 'ひじき煮', emoji: '🌑', attr: 'fiber', color: 'black', n: 2, yum: 1, tags: ['kaiso'] },
  { key: 'kinoko', name: 'きのこソテー', emoji: '🍄', attr: 'fiber', color: 'brown', n: 2, yum: 2, tags: ['kinoko'] },
  { key: 'wakame', name: 'わかめの酢の物', emoji: '🌿', attr: 'fiber', color: 'green', n: 1, yum: 1, tags: ['kaiso'] },
  { key: 'namasu', name: '大根なます', emoji: '🤍', attr: 'fiber', color: 'white', n: 2, yum: 1 },
  { key: 'namul', name: 'もやしナムル', emoji: '🌱', attr: 'fiber', color: 'white', n: 1, yum: 2 },
  { key: 'okra', name: 'オクラのごま和え', emoji: '⭐', attr: 'fiber', color: 'green', n: 1, yum: 1 },
  { key: 'tempura', name: '野菜の天ぷら', emoji: '🍤', attr: 'fiber', color: 'yellow', n: 1, yum: 3, junk: 'fried',
    trivia: '野菜でも、揚げると油をたっぷり吸います。' },

  // ---------- 炭水化物（主食・いも・かぼちゃ） ----------
  { key: 'rice', name: '白ごはん', emoji: '🍚', attr: 'carb', color: 'white', n: 4, yum: 2 },
  { key: 'genmai', name: '玄米ごはん', emoji: '🍙', attr: 'carb', color: 'brown', n: 2, yum: 1, tags: ['whole'] },
  { key: 'zakkoku', name: '雑穀おにぎり', emoji: '🍙', attr: 'carb', color: 'black', n: 2, yum: 2, tags: ['whole'] },
  { key: 'pan', name: '全粒粉パン', emoji: '🍞', attr: 'carb', color: 'brown', n: 1, yum: 2, tags: ['whole'] },
  { key: 'satsuma', name: 'ふかしさつまいも', emoji: '🍠', attr: 'carb', color: 'yellow', n: 2, yum: 2, looks: 'fiber',
    trivia: 'いも類は野菜っぽく見えても、炭水化物のなかま。' },
  { key: 'kabocha', name: 'かぼちゃの煮物', emoji: '🎃', attr: 'carb', color: 'yellow', n: 2, yum: 2, looks: 'fiber',
    trivia: 'かぼちゃは甘くてホクホク＝炭水化物のなかま。' },
  { key: 'corn', name: 'とうもろこし', emoji: '🌽', attr: 'carb', color: 'yellow', n: 1, yum: 2, looks: 'fiber',
    trivia: 'とうもろこしは穀物のなかま。炭水化物です。' },
  { key: 'potesara', name: 'ポテトサラダ', emoji: '🥔', attr: 'carb', color: 'white', n: 1, yum: 3, looks: 'fiber',
    trivia: '「サラダ」でも主役はじゃがいも＝炭水化物！' },
  { key: 'oomori', name: '大盛りごはん', emoji: '🍚', attr: 'carb', color: 'white', n: 1, yum: 3, size: 2,
    trivia: '大盛りは2マスぶん。炭水化物2つとして数えます。' },
  { key: 'yakisoba', name: '焼きそば', emoji: '🍝', attr: 'carb', color: 'brown', n: 1, yum: 3, junk: 'oily' },
  { key: 'korokke', name: 'コロッケ', emoji: '🟫', attr: 'carb', color: 'brown', n: 1, yum: 3, junk: 'fried' },
  { key: 'fries', name: 'フライドポテト', emoji: '🍟', attr: 'carb', color: 'yellow', n: 1, yum: 3, junk: 'fried' },
  { key: 'napolitan', name: 'ナポリタン', emoji: '🍝', attr: 'carb', color: 'red', n: 1, yum: 3, junk: 'oily' },
  { key: 'purin', name: 'プリン', emoji: '🍮', attr: 'carb', color: 'yellow', n: 1, yum: 3, junk: 'sweet' },

  // ---------- たんぱく質（肉・魚・卵・大豆） ----------
  { key: 'sake', name: '焼き鮭', emoji: '🐟', attr: 'protein', color: 'red', n: 2, yum: 2 },
  { key: 'tamagoyaki', name: '卵焼き', emoji: '🍳', attr: 'protein', color: 'yellow', n: 3, yum: 2 },
  { key: 'teriyaki', name: '鶏むね照り焼き', emoji: '🍗', attr: 'protein', color: 'brown', n: 2, yum: 3 },
  { key: 'tofuhamb', name: '豆腐ハンバーグ', emoji: '🟤', attr: 'protein', color: 'brown', n: 1, yum: 2 },
  { key: 'edamame', name: '枝豆', emoji: '🫛', attr: 'protein', color: 'green', n: 1, yum: 1, looks: 'fiber',
    trivia: '枝豆は若い大豆。たんぱく質のなかまです。' },
  { key: 'atsuage', name: '厚揚げの煮物', emoji: '🧈', attr: 'protein', color: 'brown', n: 1, yum: 2 },
  { key: 'yudetamago', name: 'ゆで卵', emoji: '🥚', attr: 'protein', color: 'white', n: 1, yum: 1 },
  { key: 'karaage', name: '唐揚げ', emoji: '🍖', attr: 'protein', color: 'brown', n: 2, yum: 3, junk: 'fried' },
  { key: 'wiener', name: 'タコさんウインナー', emoji: '🐙', attr: 'protein', color: 'red', n: 2, yum: 3, junk: 'oily',
    trivia: 'ウインナーは加工肉。脂が多めなので、ときどきにしよう。' },
  { key: 'nugget', name: 'チキンナゲット', emoji: '🍗', attr: 'protein', color: 'yellow', n: 1, yum: 3, junk: 'fried' },
  { key: 'ebifry', name: 'エビフライ', emoji: '🦐', attr: 'protein', color: 'brown', n: 1, yum: 3, junk: 'fried' },
];

/**
 * 特別カード（お弁当箱には入れない）。手番中に1枚、手番を使わずに使える。
 *   fridge  : 山札の上3枚から1枚えらんで手札に
 *   snack   : お弁当箱の食材を1つ取り出す（入れまちがいの修正）
 *   shopping: チーム全員が1枚ずつ引く
 */
const SPECIALS = [
  { key: 'fridge', name: '冷蔵庫をのぞく', emoji: '🧊', special: 'fridge', n: 3,
    text: '山札の上から3枚見て、1枚を手札に入れる' },
  { key: 'snack', name: 'つまみ食い', emoji: '😋', special: 'snack', n: 2,
    text: 'お弁当箱の食材を1つ食べて、マスを空ける' },
  { key: 'shopping', name: 'みんなで買い出し', emoji: '🛒', special: 'shopping', n: 2,
    text: 'チーム全員が山札から1枚ずつ引く' },
];

/** お弁当ごとのお題。check(cards) が true なら +10 点 */
const ODAI = [
  {
    key: 'signal', title: '信号弁当', text: '赤・黄・緑の3色をそろえよう',
    check: (cs) => ['red', 'yellow', 'green'].every((c) => cs.some((x) => x.color === c)),
  },
  {
    key: 'nofry', title: '揚げ物ゼロ', text: '揚げ物・甘いもの・油多めを入れない',
    check: (cs) => cs.length > 0 && cs.every((x) => !x.junk),
  },
  {
    key: 'yamaumi', title: '山と海の幸', text: 'きのこか海藻を1つ以上入れよう',
    check: (cs) => cs.some((x) => (x.tags || []).some((t) => t === 'kinoko' || t === 'kaiso')),
  },
  {
    key: 'unique', title: 'ぜんぶちがう', text: '同じ食材を2つ入れない',
    check: (cs) => cs.length > 0 && new Set(cs.map((x) => x.key)).size === cs.length,
  },
  {
    key: 'chairo', title: '茶色ひかえめ', text: '茶色の食材は1つまで',
    check: (cs) => cs.filter((x) => x.color === 'brown').length <= 1,
  },
  {
    key: 'whole', title: '主食をグレードアップ', text: '玄米・雑穀・全粒粉を入れよう',
    check: (cs) => cs.some((x) => (x.tags || []).includes('whole')),
  },
];

/** 1枚ずつに展開した山札（id つき） */
function buildDeck() {
  const deck = [];
  let id = 0;
  for (const f of [...FOODS, ...SPECIALS]) {
    for (let i = 0; i < f.n; i++) {
      const { n, ...card } = f;
      deck.push({ ...card, id: `c${id++}` });
    }
  }
  return deck;
}

module.exports = { FOODS, SPECIALS, ODAI, buildDeck };
