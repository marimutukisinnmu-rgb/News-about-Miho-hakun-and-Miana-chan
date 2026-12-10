(() => {
  "use strict";

  const STORAGE_KEY = "mhn.todo-list.v1";
  const form = document.getElementById("taskForm");
  const list = document.getElementById("taskList");
  const empty = document.getElementById("emptyMessage");
  const statusMessage = document.getElementById("statusMessage");
  const clearCompleted = document.getElementById("clearCompleted");
  const filterButtons = Array.from(document.querySelectorAll("[data-filter]"));
  if (!form || !list || !empty || !statusMessage || !clearCompleted) return;

  const fields = {
    name: document.getElementById("taskName"),
    due: document.getElementById("taskDue"),
    note: document.getElementById("taskNote")
  };
  if (!fields.name || !fields.due || !fields.note) return;

  let tasks = [];
  let filter = "all";

  function localDateString(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + d;
  }

  function validDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(value + "T00:00:00");
    return Number.isFinite(parsed.getTime()) && localDateString(parsed) === value;
  }

  function makeId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "task-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
      statusMessage.textContent = "このブラウザに保存しました。";
      return true;
    } catch (_) {
      statusMessage.textContent = "保存できませんでした。ブラウザの保存容量や設定を確認してください。";
      return false;
    }
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((task) =>
        task && typeof task.id === "string" &&
        typeof task.title === "string" && task.title.length <= 160 &&
        validDate(task.due) &&
        typeof task.note === "string" && task.note.length <= 500 &&
        typeof task.createdAt === "string" &&
        Number.isFinite(Date.parse(task.createdAt)) &&
        ["todo", "doing", "done"].includes(task.stage)
      );
    } catch (_) {
      statusMessage.textContent = "保存データを読み込めませんでした。";
      return [];
    }
  }

  function stageLabel(stage) {
    return stage === "done" ? "完了" : stage === "doing" ? "進行中" : "未着手";
  }

  function dueLabel(due, stage) {
    if (stage === "done") return "完了";
    const today = localDateString();
    if (due < today) return "期限超過";
    if (due === today) return "今日まで";
    return "期限 " + due.replaceAll("-", "/");
  }

  function visibleTasks() {
    const today = localDateString();
    return tasks.filter((task) => {
      if (filter === "active") return task.stage !== "done";
      if (filter === "done") return task.stage === "done";
      if (filter === "overdue") return task.stage !== "done" && task.due < today;
      return true;
    }).sort((a, b) => {
      if (a.stage === "done" && b.stage !== "done") return 1;
      if (a.stage !== "done" && b.stage === "done") return -1;
      return a.due.localeCompare(b.due) || a.createdAt.localeCompare(b.createdAt);
    });
  }

  function updateSummary() {
    const total = tasks.length;
    const completed = tasks.filter((task) => task.stage === "done").length;
    const active = total - completed;
    const overdue = tasks.filter((task) => task.stage !== "done" && task.due < localDateString()).length;
    const percent = total ? Math.round(completed / total * 100) : 0;
    document.getElementById("totalCount").textContent = String(total);
    document.getElementById("activeCount").textContent = String(active);
    document.getElementById("overdueCount").textContent = String(overdue);
    document.getElementById("completedCount").textContent = String(completed);
    document.getElementById("progressBar").value = total ? completed / total : 0;
    document.getElementById("progressText").textContent = percent + "%";
    clearCompleted.disabled = completed === 0;
  }

  function createTaskCard(task) {
    const item = document.createElement("li");
    item.className = "task-card" + (task.stage === "done" ? " completed" : "");

    const top = document.createElement("div");
    top.className = "task-top";
    const title = document.createElement("h3");
    title.className = "task-title";
    title.textContent = task.title;
    const stagePill = document.createElement("span");
    stagePill.className = "pill" + (task.stage === "done" ? " done" : "");
    stagePill.textContent = stageLabel(task.stage);
    top.append(title, stagePill);

    const meta = document.createElement("div");
    meta.className = "task-meta";
    const due = document.createElement("span");
    const overdue = task.stage !== "done" && task.due < localDateString();
    const today = task.stage !== "done" && task.due === localDateString();
    due.className = "pill" + (overdue ? " overdue" : today ? " today" : "");
    due.textContent = dueLabel(task.due, task.stage);
    meta.appendChild(due);

    const controls = document.createElement("div");
    controls.className = "task-controls";
    const doneLabel = document.createElement("label");
    doneLabel.className = "done-control";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = task.stage === "done";
    checkbox.setAttribute("aria-label", task.title + "を完了にする");
    checkbox.addEventListener("change", () => {
      task.stage = checkbox.checked ? "done" : "todo";
      save();
      render();
    });
    doneLabel.append(checkbox, document.createTextNode("完了"));

    const stageWrap = document.createElement("div");
    stageWrap.className = "status-control";
    const stageLabelEl = document.createElement("label");
    stageLabelEl.textContent = "プロセス";
    const select = document.createElement("select");
    select.setAttribute("aria-label", task.title + "のプロセス");
    [["todo", "未着手"], ["doing", "進行中"], ["done", "完了"]].forEach(([value, label]) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      option.selected = task.stage === value;
      select.appendChild(option);
    });
    select.addEventListener("change", () => {
      task.stage = select.value;
      save();
      render();
    });
    stageWrap.append(stageLabelEl, select);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "secondary delete";
    remove.textContent = "削除";
    remove.setAttribute("aria-label", task.title + "を削除");
    remove.addEventListener("click", () => {
      tasks = tasks.filter((entry) => entry.id !== task.id);
      save();
      render();
    });
    controls.append(doneLabel, stageWrap, remove);
    item.append(top, meta);
    if (task.note) {
      const note = document.createElement("p");
      note.className = "task-note";
      note.textContent = task.note;
      item.appendChild(note);
    }
    item.appendChild(controls);
    return item;
  }

  function render() {
    updateSummary();
    list.replaceChildren();
    const shown = visibleTasks();
    shown.forEach((task) => list.appendChild(createTaskCard(task)));
    empty.hidden = shown.length !== 0;
    empty.textContent = tasks.length === 0
      ? "まだ項目がありません。上のフォームから追加できます。"
      : "この条件に合う項目はありません。";
    filterButtons.forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.filter === filter));
    });
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const title = fields.name.value.normalize("NFC").trim();
    const due = fields.due.value;
    const note = fields.note.value.normalize("NFC").trim();
    if (!title || title.length > 160 || !validDate(due) || note.length > 500) {
      statusMessage.textContent = "やることと正しい期限を入力してください。";
      return;
    }
    tasks.push({
      id: makeId(),
      title,
      due,
      note,
      stage: "todo",
      createdAt: new Date().toISOString()
    });
    if (save()) {
      form.reset();
      fields.due.value = localDateString();
    }
    render();
  });

  filterButtons.forEach((button) => {
    button.addEventListener("click", () => {
      filter = button.dataset.filter;
      render();
    });
  });

  clearCompleted.addEventListener("click", () => {
    const completed = tasks.filter((task) => task.stage === "done").length;
    if (!completed) return;
    tasks = tasks.filter((task) => task.stage !== "done");
    save();
    render();
  });

  tasks = load();
  fields.due.value = localDateString();
  render();
})();
