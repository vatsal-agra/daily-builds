// Long searches run here, off the page's own thread.
import { Method } from '../src/method.js';
import { compose } from '../src/compose.js';
import { extentTheorem } from '../src/theorem.js';
import { findMethods } from '../src/finder.js';
import { RingingError } from '../src/row.js';

export function workerMain(scope) {
  scope.onmessage = ({ data }) => {
    const { job, notation, stage, options } = data;
    try {
      let result;
      if (job === 'compose') {
        result = compose(new Method(notation, stage), { ...options, onFound: (touch) => scope.postMessage({ found: touch }) });
      } else if (job === 'theorem') result = extentTheorem(new Method(notation, stage), 'b');
      else if (job === 'find') {
        const r = findMethods(stage, options.path, options);
        result = { exhausted: r.exhausted, methods: r.methods.map((m) => ({ notation: m.notation, class: m.analyse().class, code: m.analyse().code })) };
      }
      scope.postMessage({ result });
    } catch (e) {
      scope.postMessage({ error: e instanceof RingingError ? e.message : `Unexpected error: ${e.message}` });
    }
  };
}
