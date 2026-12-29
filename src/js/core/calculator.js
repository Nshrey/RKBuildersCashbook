// Safe arithmetic used by entry forms, reports and site tools. No eval.
// Classic script: inline event handlers and existing shared bindings remain compatible.

function safeMath(expression) {
  const s = String(expression)
    .replace(/,/g, "")
    .replace(/[×]/g, "*")
    .replace(/[÷]/g, "/")
    .replace(/[−]/g, "-")
    .replace(/%/g, "/100")
    .trim();
  if (!s || !/^[0-9+\-*/().\s]+$/.test(s)) return NaN;
  let i = 0;
  function ws() {
    while (/\s/.test(s[i] || "")) i++;
  }
  function primary() {
    ws();
    if (s[i] === "+") {
      i++;
      return primary();
    }
    if (s[i] === "-") {
      i++;
      return -primary();
    }
    if (s[i] === "(") {
      i++;
      const v = expr();
      ws();
      if (s[i++] !== ")") throw 0;
      return v;
    }
    const m = s.slice(i).match(/^(?:\d+(?:\.\d*)?|\.\d+)/);
    if (!m) throw 0;
    i += m[0].length;
    return Number(m[0]);
  }
  function term() {
    let v = primary();
    for (;;) {
      ws();
      const op = s[i];
      if (op !== "*" && op !== "/") break;
      i++;
      const b = primary();
      if (op === "/" && b === 0) throw 0;
      v = op === "*" ? v * b : v / b;
    }
    return v;
  }
  function expr() {
    let v = term();
    for (;;) {
      ws();
      const op = s[i];
      if (op !== "+" && op !== "-") break;
      i++;
      const b = term();
      v = op === "+" ? v + b : v - b;
    }
    return v;
  }
  try {
    const v = expr();
    ws();
    return i === s.length && Number.isFinite(v)
      ? Math.round(v * 100000000) / 100000000
      : NaN;
  } catch (e) {
    return NaN;
  }
}

function ev(s) {
  return safeMath(s);
}
