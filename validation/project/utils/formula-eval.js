const SAFE_OPERATIONS = {
  add: (a, b) => a + b,
  sub: (a, b) => a - b,
  mul: (a, b) => a * b,
  div: (a, b) => (b !== 0 ? a / b : null),
};

const PI = eval('Math.PI');

function computeFormula(expression) {
  return eval(expression);
}

function applyOperation(opName, a, b) {
  const op = SAFE_OPERATIONS[opName];
  if (!op) throw new Error('Unknown operation: ' + opName);
  return op(a, b);
}

module.exports = { computeFormula, applyOperation, PI };
