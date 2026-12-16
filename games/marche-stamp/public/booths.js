// スタンプラリーの設定。ブースを増やすときは booths に1行足し、
// 印刷用/codes.js の CODES にも同じ id でコードを足す（hash は cyrb53("id:コード") で作り直す）。
// 元データ: 出店者提出.xlsx「マルシェ内容」（18ブース）
window.RALLY = {
  eventName: "ノザワナマルシェ",
  eventDate: "2026年11月29日（日）",
  eventPlace: "蔵シック館",
  storageKey: "marche-stamp-v1",
  // 特典のしきい値。count 個集めたら受け取れる。
  rewards: [
    { count: 3, label: "達成賞", note: "受付でこの画面をお見せください" },
    { count: 18, label: "コンプリート賞", note: "全ブース満願。受付でこの画面をお見せください" },
  ],
  // 予約・空き状況（Googleスプレッドシート「アプリ公開用」タブをウェブに公開したCSV）。
  // csvUrl が空なら空き状況は出さない。eventDay の日だけ「今の時刻より後」で絞り込む。
  availability: {
    csvUrl: "https://docs.google.com/spreadsheets/d/e/2PACX-1vQLVpgESlvPs3Ekxif9tLrKClfI2Ddpz4sNUDwKR9FUcXPowoij7w6O4aPQN7TlgTj4BXu8SGX04jXQ/pub?gid=3&single=true&output=csv",
    eventDay: "2026-11-29",
  },
  staffPinHash: "97ee1e2765542",
  // tag: 何をしているかを一言で（朱印帖・地図で大きく出す）／desc: 詳しい画面の説明文
  // menu: 出店タイトル（出店者が書いたまま）／stamp: 朱印に入れる短い名前（省略時は shop の最後の語）
  booths: [
    { id: "b01", tag: "数秘術とタロット", desc: "生まれた日から見る数秘術とタロットで、あなたに合う働き方をお伝えします。", shop: "CHOCOLATE HAPPY", owner: "石原恵実", menu: "数秘術で見るあなたに合う働き方", stamp: "HAPPY", hash: "1e5090e34e6be8" },
    { id: "b02", tag: "水素吸入", desc: "全身から脳まで洗う⁈ 水素吸入を体験できます。", shop: "salon ありの恵", owner: "青柳栄美", menu: "全身から脳まで洗う⁈ 水素吸入体験", stamp: "ありの恵", hash: "18fa06a2197e8f" },
    { id: "b03", tag: "撮影・写真展", desc: "なりたいあなたをポージングで表現して撮影（データは後日お渡し）。野の花の写真と詩のポストカード・額装作品も販売。", shop: "ポートレート安曇野+", owner: "青柳貴大", menu: "あなたもモデル？決めポージングで撮る映える一枚！／野の花の写真と詩 展示販売", stamp: "安曇野+", hash: "4e28b89499c6c" },
    { id: "b04", tag: "タロット占い", desc: "仕事・恋愛・人間関係のお悩みを、タロットで読み解きます。", shop: "やさしい珈琲の店 3月9日", owner: "ほしのしほ", menu: "あなたの近未来を読み解くタロット占い", stamp: "3月9日", hash: "2f09ff78d729" },
    { id: "b05", tag: "カラー・星占い", desc: "お悩みに合わせて、自分らしい色で心を彩るカラーセラピーと、西洋占星術。オラクルカードセッションも。", shop: "運命の待ち合わせ場所 心彩 -koiro-", owner: "刈田瑛子", menu: "カラーセラピー／西洋占星術／オラクルカードセッション", stamp: "心彩", hash: "19cf30b0db697c" },
    { id: "b06", tag: "プチピラティス体験", desc: "短い時間で気軽に体験できる、プチピラティス。", shop: "facial&body freasy（フリージー）", owner: "浅川弥生", menu: "プチピラティス体験", stamp: "freasy", hash: "1a2f259d3f16b9" },
    { id: "b07", tag: "色占い・波動測定", desc: "36色の色彩表で心身の状態をチェック。波動測定器で「人生の流れ」なども測れます。", shop: "KAZAN", owner: "中野たかまさ", menu: "色占い・エネルギー波動測定", stamp: "KAZAN", hash: "8395bf212ecf5" },
    { id: "b08", tag: "AI肌分析", desc: "AIでお肌を分析し、肌悩みの原因とおすすめのお手入れをお伝えします。サンプル・野菜ジュース付き。", shop: "メナードフェイシャルサロン 松本惣社", owner: "細矢文", menu: "AIでお肌分析", stamp: "メナード", hash: "12ee52a2196f8e" },
    { id: "b09", tag: "開運セッション", desc: "人生が変わる思考ぐせや観念を見つける、開運のためのプチセッション。", shop: "陰陽師", owner: "丸山優子（イモアライユウコ）", menu: "開運のためのプチセッション", stamp: "陰陽師", hash: "16319ff10d5f0f" },
    { id: "b10", tag: "足裏診断", desc: "足裏から健康状態をチェック。足裏診断とマッサージを体験できます。", shop: "リラクゼーションサロン シュシュ", owner: "諏訪まゆみ", menu: "たった足裏であなたの健康状態丸分かり！", stamp: "シュシュ", hash: "198dfd4e87feaf" },
    { id: "b11", tag: "ゲーム体験・本", desc: "オリジナルゲームの体験と、書籍の販売。", shop: "だいだい屋", owner: "中村大地", menu: "オリジナルゲーム体験と書籍の販売", stamp: "だいだい屋", hash: "1ccfdd02eb8f17" },
    { id: "b12", tag: "絵画のような写真", desc: "プロカメラマンが絵画のような家族写真を撮影。その場で雑誌風に加工してプリントもできます。", shop: "glitter balloons", owner: "吉田佳奈", menu: "絵画のような家族写真／写真を雑誌風につくろう！", stamp: "glitter", hash: "17279481029822" },
    { id: "b13", tag: "ドラマワーク", desc: "観る・聴く・感じる・表す力を遊びながら磨くグループワーク。子どもから大人まで、1回1時間。", shop: "つなば なかざわりえ", owner: "なかざわりえ", menu: "想像力全開★観る・聴く・感じる・表す ― 遊びながら磨くドラマワーク体験", when: "午前のみ（午後は同じ部屋で公演）", stamp: "つなば", hash: "117e3c62379e46" },
    { id: "b14", tag: "ドレス試着会", desc: "いろいろなドレスを実際に試着できます。", shop: "宮澤理恵", owner: "宮澤理恵", menu: "ドレス試着会", stamp: "ドレス", hash: "d9cca21a173ec" },
    { id: "b15", tag: "自然栽培米", desc: "北アルプスの水で育てた、農薬・肥料不使用の自然栽培米を販売（3kg・5kg）。", shop: "自然栽培米プロジェクト ノア", owner: "田原大輔", menu: "自然栽培米直売！ 北アルプスの水で育てた農薬・肥料不使用のお米", stamp: "ノア", hash: "7cc61b1e211e6" },
    { id: "b16", tag: "スピ占い・雑貨", desc: "心が軽くなる占い鑑定と、心を込めたハンドメイド雑貨の販売。", shop: "占い処えみためさやか", owner: "深澤佐夜香", menu: "ココロ軽やか＆笑顔になれる♪ あなたに必要なメッセージ＆雑貨", stamp: "えみため", hash: "9845053e8ca35" },
    { id: "b17", tag: "ヘッドスパ・耳つぼ", desc: "ドライヘッドスパと耳つぼセラピー。", shop: "サロン kinoe", owner: "栗林喜之江", menu: "ドライヘッドスパ＆耳つぼセラピー", stamp: "kinoe", hash: "10d96e2853f32e" },
    { id: "b18", tag: "パーソナルカラー体験", desc: "色の布を顔の近くに当てて、お肌を明るく見せる色を体験します。", shop: "サロンLINO", owner: "渡辺芳恵", menu: "パーソナルカラー体験", stamp: "LINO", hash: "1d270ae9efaf55" },
  ],
};
