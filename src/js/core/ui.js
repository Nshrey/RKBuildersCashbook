// Shared dialogs, toast messages, password inputs and error handling.
// Classic script: inline event handlers and existing shared bindings remain compatible.

function toast(m) {
  const e = $("toast");
  e.textContent = m;
  e.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (e.hidden = true), 6000);
}

window.addEventListener("error", (e) => {
  console.error("Cash Book error", e.error || e.message);
  const t = $("toast");
  if (t) {
    t.textContent =
      "Something went wrong. Your saved entries should remain safe; please reopen the app and try again.";
    t.hidden = false;
  }
});

window.addEventListener("unhandledrejection", (e) => {
  console.error("Cash Book async error", e.reason);
  const t = $("toast");
  if (t) {
    t.textContent =
      "A background task failed. Please retry; your existing entries have not been intentionally changed.";
    t.hidden = false;
  }
});

function openSheet(html, onSave) {
  window.RKUI?.disposeSheet();
  $("box").innerHTML = html;
  $("sheet").hidden = false;
  S._cb = onSave;
  window.RKUI?.enhanceSheet();
}

function closeSheet() {
  window.RKUI?.disposeSheet();
  $("sheet").hidden = true;
  $("sheet").classList.remove("full");
}

$("sheet").addEventListener("click", (e) => {
  if (e.target.id === "sheet") closeSheet();
});

function formSheet(title, fields, saveLabel, cb, extra = "") {
  openSheet(
    `<h2 style="margin-top:0">${title}</h2>${fields}${extra}<div class="acts"><button class="btn ghost" onclick="closeSheet()">Cancel</button><button class="btn" onclick="S._cb()">${saveLabel}</button></div>`,
    cb,
  );
}

const passwordInput = (id, autocomplete) =>
  `<div class="pin-entry"><input id="${id}" type="password" autocomplete="${autocomplete}"><button class="btn ghost pin-toggle" type="button" onclick="togglePassword('${id}',this)">Show</button></div>`;

function togglePassword(id, btn) {
  const show = $(id).type === "password";
  $(id).type = show ? "text" : "password";
  btn.textContent = show ? "Hide" : "Show";
}

// Asks before removing something, then removes it on the server.
function confirmRemoval(title, text, work) {
  openSheet(
    `<h2 style="margin-top:0">${title}</h2><div class="mute">${text}</div><div class="acts"><button class="btn ghost" onclick="closeSheet()">Keep it</button><button class="btn bad" onclick="S._cb()">Remove</button></div>`,
    async () => {
      if (await onServer(work)) closeSheet();
    },
  );
}
