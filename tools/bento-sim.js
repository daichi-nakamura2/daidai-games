// 3:2:1 お弁当箱ゲームのバランス確認。CPUだけで本物のエンジンを回して点数の分布を出す。
//   使い方: node tools/bento-sim.js [回数] [coop|battle]
const reg = require('../games/bento-321/server.js');
reg({ nsp: { on() {}, to() { return { emit() {} }; } } });
const I = reg._internals;
const N = +process.argv[2] || 1000;
const MODE = process.argv[3] || 'coop';

function play() {
  const room = I.createRoom('sim', 'SIM');
  room.players.get('sim').isCpu = true; // 人役もCPUにする
  room.players.get('sim').auto = true;
  if (MODE === 'battle') I.setMode(room, 'battle');
  I.startGame(room);
  while (room.phase === 'playing') {
    if (room.step === 'turn' || room.step === 'fridge') I.cpuTakeTurn(room, room.players.get(room.actorId));
    else if (room.step === 'check') I.reveal(room);
    else I.advanceFromResult(room);
  }
  I.clearTimer(room);
  I.rooms.delete(room.code);
  return room;
}

const totals = [];
let perfect = 0, junk = 0, odai = 0, bentos = 0;
let hits = 0, misses = 0, escaped = 0, lies = 0, wins = [0, 0, 0], gap = 0;
const titles = {};
for (let g = 0; g < N; g++) {
  const room = play();
  for (const r of room.history) for (const t of r.teams) {
    bentos++;
    perfect += t.result.perfect ? 1 : 0; junk += t.result.junk; odai += t.result.odaiOk ? 1 : 0;
    hits += t.check.hits.length; misses += t.check.misses.length; escaped += t.check.escaped.length;
    lies += t.cards.filter((c) => c.decl !== c.attr).length;
  }
  if (MODE === 'battle') {
    const f = room.final; wins[f.winner < 0 ? 2 : f.winner]++; gap += Math.abs(f.totals[0] - f.totals[1]);
    totals.push(...f.totals);
  } else {
    totals.push(room.final.total);
    titles[room.final.title] = (titles[room.final.title] || 0) + 1;
  }
}
totals.sort((a, b) => a - b);
const pct = (p) => totals[Math.floor(totals.length * p / 100)];
console.log(`${MODE} ${N}戦  合計点 10%:${pct(10)} 中央:${pct(50)} 90%:${pct(90)} 最高:${totals[totals.length - 1]}`);
console.log(`魔法の比率 ${(perfect / bentos * 100).toFixed(0)}%  揚げ物など/弁当 ${(junk / bentos).toFixed(2)}  お題クリア ${(odai / bentos * 100).toFixed(0)}%`);
if (MODE === 'battle') {
  console.log(`宣言ミス/弁当 ${(lies / bentos).toFixed(2)}  ダウト成功 ${(hits / bentos).toFixed(2)}  ダウト失敗 ${(misses / bentos).toFixed(2)}  見のがし ${(escaped / bentos).toFixed(2)}`);
  console.log(`勝ち 先攻チーム${wins[0]} 後攻チーム${wins[1]} 引き分け${wins[2]}  平均点差 ${(gap / N).toFixed(1)}`);
} else console.log(titles);
process.exit(0);
