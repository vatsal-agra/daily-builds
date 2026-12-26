export function random(seed) { let s = seed; return (n) => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return Math.floor((s / 0x80000000) * n); }; }
