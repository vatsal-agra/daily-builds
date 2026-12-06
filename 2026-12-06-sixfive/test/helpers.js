import { Machine } from '../src/machine.js';
import { assemble } from '../src/assembler.js';

/** Assemble `src` (default origin $0600), run until BRK; return machine. */
export function runAsm(src, { cycles = 1_000_000, seed = 1, setup } = {}) {
  const m = new Machine({ seed });
  m.loadSource(src.includes('.org') ? src : `.org $0600\nstart:\n${src}\n BRK\n`);
  if (setup) setup(m);
  m.run(cycles);
  return m;
}
/** Execute raw bytes at $0600 for n instructions. */
export function runBytes(bytes, n, init = {}) {
  const m = new Machine();
  m.mem.set(bytes, 0x0600);
  m.cpu.pc = 0x0600;
  Object.assign(m.cpu, init);
  for (let i = 0; i < n; i++) m.cpu.step();
  return m;
}
export { assemble, Machine };
