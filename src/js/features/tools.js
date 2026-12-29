// On-site calculator and measurement conversion.
// Classic script: inline event handlers and existing shared bindings remain compatible.

function toolsView() {
  const tile = (ic, l, t) =>
    `<button class="tile" onclick="go('${t}')"><span class="ti">${appIcon(ic)}</span><span>${l}</span></button>`;
  return `<div class="grid">${tile("calculator", "Calculator", "calc")}${tile("measure", "Measurements", "meas")}</div>`;
}

// What is typed in the calculator.
let CE = "";

function calcView() {
  CE = "";
  return `<div class="card"><div class="mute" id="cexp">&nbsp;</div><div class="big" id="cd" style="text-align:right">0</div></div><div class="kp">${["C", "⌫", "%", "÷", "7", "8", "9", "×", "4", "5", "6", "−", "1", "2", "3", "+", "0", ".", "(", ")"].map((k) => `<button class="key ${"÷×−+".includes(k) ? "op" : ""}" onclick="calcKey('${k}')">${k}</button>`).join("")}<button class="key eq" style="grid-column:span 4" onclick="calcKey('=')">=</button></div>`;
}

function calcKey(k) {
  if (k === "C") {
    CE = "";
    $("cexp").innerHTML = "&nbsp;";
  } else if (k === "⌫") CE = CE.slice(0, -1);
  else if (k === "=") {
    const v = ev(
      CE.replace(/×/g, "*")
        .replace(/÷/g, "/")
        .replace(/−/g, "-")
        .replace(/%/g, "/100"),
    );
    if (!isNaN(v)) {
      $("cexp").textContent = CE + " =";
      CE = String(+v.toFixed(8));
    }
  } else CE += k;
  $("cd").textContent = CE || "0";
}

const UN = {
  Length: {
    mm: 0.001,
    cm: 0.01,
    m: 1,
    km: 1000,
    inch: 0.0254,
    ft: 0.3048,
    yard: 0.9144,
    mile: 1609.344,
  },
  Weight: {
    g: 0.001,
    kg: 1,
    quintal: 100,
    tonne: 1000,
    lb: 0.45359237,
    oz: 0.028349523,
  },
  Area: {
    "sq ft": 0.09290304,
    "sq yd": 0.83612736,
    "sq m": 1,
    acre: 4046.8564224,
    hectare: 10000,
  },
  Volume: {
    ml: 0.001,
    litre: 1,
    "m³": 1000,
    "cu ft": 28.316846592,
    "gallon (US)": 3.785411784,
  },
  Temperature: { "°C": 1, "°F": 1, K: 1 },
};

function measView() {
  return `<div class="card"><label>Type</label><select id="mc" onchange="measInit()">${Object.keys(
    UN,
  )
    .map((k) => `<option>${k}</option>`)
    .join(
      "",
    )}</select><label>Value</label><input id="mv" inputmode="decimal" value="1" oninput="measCalc()"><label>From</label><select id="mf" onchange="measCalc()"></select><label>To</label><select id="mt" onchange="measCalc()"></select><div class="big" id="mr" style="margin-top:12px"></div></div>`;
}

function measInit() {
  const u = Object.keys(UN[$("mc").value]),
    o = u.map((x) => `<option>${x}</option>`).join("");
  $("mf").innerHTML = o;
  $("mt").innerHTML = o;
  $("mt").selectedIndex = Math.min(1, u.length - 1);
  measCalc();
}

function measCalc() {
  const c = $("mc").value,
    f = $("mf").value,
    t = $("mt").value,
    v = ev($("mv").value);
  let r;
  if (isNaN(v)) {
    $("mr").textContent = "Enter a number";
    return;
  }
  if (c === "Temperature") {
    const C = f === "°C" ? v : f === "°F" ? ((v - 32) * 5) / 9 : v - 273.15;
    r = t === "°C" ? C : t === "°F" ? (C * 9) / 5 + 32 : C + 273.15;
  } else r = (v * UN[c][f]) / UN[c][t];
  $("mr").textContent =
    r.toLocaleString(undefined, { maximumFractionDigits: 6 }) + " " + t;
}

function appIcon(key) {
  const paths = {
    business:
      '<path d="M3 21h18M5 21V8l7-5 7 5v13M9 21v-7h6v7M8 10h.01M16 10h.01"/>',
    personal:
      '<circle cx="12" cy="8" r="3.5"/><path d="M5 21c.5-4 3-6 7-6s6.5 2 7 6"/>',
    tools:
      '<path d="M14 6l4 4M5 19l7-7M14 4a4 4 0 0 0 5 5l-8 8-4-4 8-8a4 4 0 0 0-1-1z"/><path d="M4 20l2-2"/>',
    data: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 16v-4m4 4V8m4 8v-6"/>',
    settings:
      '<circle cx="12" cy="12" r="3"/><path d="M19 13.5l2 1.2-2 3.4-2.2-1a8 8 0 0 1-2 .9l-.4 2.4h-4.8l-.4-2.4a8 8 0 0 1-2-.9l-2.2 1-2-3.4 2-1.2a8 8 0 0 1 0-2.3l-2-1.2 2-3.4 2.2 1a8 8 0 0 1 2-.9l.4-2.4h4.8l.4 2.4a8 8 0 0 1 2 .9l2.2-1 2 3.4-2 1.2a8 8 0 0 1 0 2.3z"/>',
    projects: '<path d="M3 20h18M5 20V9l7-5 7 5v11M9 20v-6h6v6"/>',
    payments:
      '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h4"/>',
    reports: '<path d="M4 20V10m5 10V4m5 16v-7m5 7V7"/>',
    vendors:
      '<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 20c.3-4 2.2-6 6-6s5.7 2 6 6m1-5c3 0 4.7 1.5 5 4"/>',
    labour:
      '<circle cx="12" cy="7" r="3"/><path d="M5 20c.4-4.5 2.7-7 7-7s6.6 2.5 7 7M4 5l2-2m12 0 2 2"/>',
    approvals: '<path d="M5 3h11l3 3v15H5zM8 11l2 2 4-4M8 17h8"/>',
    sources:
      '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h4"/>',
    materials: '<path d="M3 8l9-5 9 5-9 5-9-5zM3 8v9l9 4 9-4V8M12 13v8"/>',
    team: '<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 20c.4-4 2.3-6 6-6s5.6 2 6 6m1-5c3 0 4.7 1.5 5 4"/>',
    accounts:
      '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 9h8M8 13h8M8 17h4"/>',
    split: '<path d="M7 7h10l-3-3m3 3-3 3M17 17H7l3-3m-3 3 3 3"/>',
    history:
      '<path d="M4 12a8 8 0 1 0 2-5.3L4 9"/><path d="M4 4v5h5m3-1v4l3 2"/>',
    calculator:
      '<rect x="5" y="3" width="14" height="18" rx="2"/><rect x="8" y="6" width="8" height="3" rx="1"/><path d="M8 13h.01M12 13h.01M16 13h.01M8 17h.01M12 17h.01M16 17h.01"/>',
    measure: '<path d="M3 7h18v10H3z"/><path d="M7 7v4m4-4v2m4-2v4m4-4v2"/>',
  };
  const map = {
    calculator: "calculator",
    measure: "measure",
    "🏗": "business",
    "👤": "personal",
    "🧮": "tools",
    "📊": "data",
    "⚙️": "settings",
    "🏢": "projects",
    "🧾": "payments",
    "📈": "reports",
    "🤝": "vendors",
    "👷": "labour",
    "✅": "approvals",
    "💼": "sources",
    "📦": "materials",
    "👥": "team",
    "👛": "accounts",
    "➗": "split",
  };
  const k = map[key] || "reports";
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[k] || paths.reports}</svg>`;
}
