// Woods and metals. Density in kg/m3, stiffness in GPa; book averages for dry wood.
// Real planks differ from these by 10 or 20 percent, which is why there is a tap test.

// ratios of the weaker directions to the grain direction, typical for hardwoods, face flat-sawn
const wood = (name, rho, E, q) => ({ name, rho, E: E * 1e9, q, wood: true, sound: [0.9, 0.45, 0.25] });
const metal = (name, rho, E, nu, q) => ({ name, rho, E: E * 1e9, nu, q, wood: false });

export const MATERIALS = {
  rosewood: wood('Honduran rosewood', 1025, 22.0, 190),
  padauk: wood('African padauk', 745, 11.7, 170),
  bubinga: wood('Bubinga', 890, 18.4, 150),
  purpleheart: wood('Purpleheart', 905, 20.3, 150),
  jatoba: wood('Jatoba', 910, 18.9, 130),
  maple: wood('Hard maple', 705, 12.6, 100),
  oak: wood('White oak', 755, 12.2, 90),
  aluminium: metal('Aluminium 6061', 2700, 68.9, 0.33, 1600),
  brass: metal('Brass', 8500, 103, 0.34, 1200),
  steel: metal('Steel', 7850, 205, 0.29, 2000),
};

/** All the constants both models need. `over` may replace E, G or rho with measured ones. */
export function material(key, over = {}) {
  const m = MATERIALS[key];
  if (!m) throw new Error(`unknown material "${key}"; choose from ${Object.keys(MATERIALS).join(', ')}`);
  const rho = over.rho || m.rho, E = over.E || m.E;
  if (!(E > 1e8 && E < 1e12 && rho > 50 && rho < 30000)) throw new Error('stiffness or density is out of any sensible range');
  if (!m.wood) { const G = E / (2 * (1 + m.nu)); return { ...m, key, rho, E, G, Gt: G, Gyz: G, Ey: E, Ez: E, nxy: m.nu, nxz: m.nu, nyz: m.nu }; }
  const G = over.G || E * 0.09;
  return { ...m, key, rho, E, G, Gt: G * 0.85, Gyz: G * 0.25, Ey: E * 0.08, Ez: E * 0.12, nxy: 0.4, nxz: 0.36, nyz: 0.35 };
}
