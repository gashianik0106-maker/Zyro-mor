// Kingmor launcher: starts the panel server and the Discord bot together.
// Heap sizes adapt to the container's memory so it fits small hosts.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');

function containerMemoryMB() {
  try {
    const v2 = fs.readFileSync('/sys/fs/cgroup/memory.max', 'utf8').trim();
    if (v2 !== 'max' && /^[0-9]+$/.test(v2)) return Math.round(parseInt(v2, 10) / 1024 / 1024);
  } catch (e) {}
  try {
    const v1 = fs.readFileSync('/sys/fs/cgroup/memory/memory.limit_in_bytes', 'utf8').trim();
    const n = parseInt(v1, 10);
    if (n > 0 && n < 1e15) return Math.round(n / 1024 / 1024);
  } catch (e) {}
  return Math.round(os.totalmem() / 1024 / 1024);
}

const memMB = containerMemoryMB();
let serverHeap = 224, botHeap = 192, semi = 8;
if (memMB <= 320) { serverHeap = 96; botHeap = 64; semi = 2; }
else if (memMB <= 768) { serverHeap = 160; botHeap = 128; }
console.log(`[kingmor] container memory ~${memMB} MB, heap caps: server ${serverHeap} MB, bot ${botHeap} MB`);

const procs = [];
function start(name, file, heap) {
  const p = spawn(process.execPath, [
    `--max-old-space-size=${heap}`,
    `--max-semi-space-size=${semi}`,
    file
  ], { stdio: 'inherit', env: process.env });
  p.on('exit', (code) => console.log(`[kingmor] ${name} exited with code ${code}`));
  procs.push(p);
  return p;
}

start('server', 'server.js', serverHeap);
start('bot', 'bot.js', botHeap);

function shutdown() {
  for (const p of procs) { try { p.kill(); } catch (e) {} }
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
