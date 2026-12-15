(() => {
"use strict";
const $ = id => document.getElementById(id);
const fields = ["heading","message","to","from","font"];
const card = $("card");
function value(name, fallback) { const item = document.querySelector('input[name="'+name+'"]:checked'); return item ? item.value : fallback; }
function update() {
  $("cardHeading").textContent = $("heading").value.trim() || "Merry Christmas!";
  $("cardMessage").textContent = $("message").value;
  $("cardTo").textContent = $("to").value.trim();
  $("cardFrom").textContent = $("from").value.trim();
  $("cardDecor").textContent = value("decor","🎄");
  const theme = value("theme","forest");
  card.className = "card " + theme + " font-" + $("font").value;
}
function snapshot() {
  const data = {};
  for (const id of fields) data[id] = $(id).value;
  data.theme = value("theme","forest");
  data.decor = value("decor","🎄");
  return data;
}
function apply(data) {
  if (!data || typeof data !== "object") return;
  for (const id of fields) if (typeof data[id] === "string") $(id).value = data[id].slice(0, id === "message" ? 280 : 32);
  for (const group of ["theme","decor"]) {
    const radios = [...document.querySelectorAll('input[name="'+group+'"]')];
    const selected = radios.find(r => r.value === data[group]);
    if (selected) selected.checked = true;
  }
  update();
}
for (const id of fields) $(id).addEventListener("input", update);
document.querySelectorAll('input[name="theme"],input[name="decor"]').forEach(el => el.addEventListener("change", update));
$("save").addEventListener("click", () => {
  try { localStorage.setItem("mhn-christmas-card-draft", JSON.stringify(snapshot())); $("status").textContent = "このブラウザに下書きを保存しました。"; }
  catch (_) { $("status").textContent = "保存できませんでした。ブラウザの保存設定を確認してください。"; }
});
$("reset").addEventListener("click", () => {
  $("heading").value = "Merry Christmas!";
  $("message").value = "すてきなクリスマスになりますように。\nあたたかくて、笑顔いっぱいの一日を！";
  $("to").value = ""; $("from").value = ""; $("font").value = "serif";
  document.querySelector('input[name="theme"][value="forest"]').checked = true;
  document.querySelector('input[name="decor"][value="🎄"]').checked = true;
  update(); $("status").textContent = "初期状態に戻しました。";
});
$("print").addEventListener("click", () => window.print());
try {
  const saved = localStorage.getItem("mhn-christmas-card-draft");
  if (saved) { apply(JSON.parse(saved)); $("status").textContent = "保存していた下書きを読み込みました。"; }
} catch (_) { $("status").textContent = "保存済みデータを読み込めませんでした。"; }
update();
})();