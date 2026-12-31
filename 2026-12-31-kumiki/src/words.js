// Solutions in words.
const WAY = [['to the right', 'to the left'], ['away from you', 'towards you'], ['up', 'down']];
export const list = (names) => (names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names.at(-1));
export const moveText = (m, labels) => {
  const who = `${m.pieces.length > 1 ? 'pieces' : 'piece'} ${list(m.pieces.map((p) => labels[p]))}`, way = WAY[m.axis][m.sign > 0 ? 0 : 1];
  return m.steps ? `Slide ${who} ${way} by ${m.steps}.` : m.sign > 0 && m.axis === 2 ? `Lift ${who} up and out.` : `Pull ${who} ${way} and out.`;
};
export const plural = (n, one, many = one + 's') => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
