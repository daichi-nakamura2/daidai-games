// 3:2:1 お弁当箱ゲームのバランス確認。CPU3人で本物のエンジンを回して点数の分布を出す。
//   使い方: node tools/bento-sim.js [回数]
const reg = require('../games/bento-321/server.js');
reg({ nsp: { on() {}, to() { return { emit() {} }; } } });
const I = reg._internals;
const N = +process.argv[2] || 1000;
const totals = [];
let perfect = 0, junk = 0, odai = 0;
const titles = {};
for (let g = 0; g < N; g++) {
  const room = I.createRoom('sim' + g, 'SIM');
  room.players.get('sim' + g).auto = true;
  I.startGame(room);
  while (room.phase === 'playing') {
    if (room.step === 'turn') I.cpuTakeTurn(room, room.players.get(room.actorId));
    else I.advanceFromResult(room);
  }
  I.clearTimer(room);
  I.rooms.delete(room.code);
  totals.push(room.final.total);
  titles[room.final.title] = (titles[room.final.title] || 0) + 1;
  for (const h of room.history) { perfect += h.result.perfect ? 1 : 0; junk += h.result.junk; odai += h.result.odaiOk ? 1 : 0; }
}
totals.sort((a, b) => a - b);
const pct = (p) => totals[Math.floor(totals.length * p / 100)];
const B = N * 3;
console.log(`${N}戦  合計点 10%:${pct(10)} 中央:${pct(50)} 90%:${pct(90)} 最高:${totals[totals.length - 1]}`);
console.log(`魔法の比率 ${(perfect / B * 100).toFixed(0)}%  揚げ物など/弁当 ${(junk / B).toFixed(2)}  お題クリア ${(odai / B * 100).toFixed(0)}%`);
console.log(titles);
process.exit(0);
