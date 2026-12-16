(() => {
  "use strict";

  const STORAGE_KEY = "mhn-todo-list-v1";
  const form = document.getElementById("taskForm");
  const nameInput = document.getElementById("taskName");
  const dueInput = document.getElementById("taskDue");
  const noteInput = document.getElementById("taskNote");
  const list = document.getElementById("taskList");
  const emptyMessage = document.getElementById("emptyMessage");
  const statusMessage = document.getElementById("statusMessage");
  const clearCompletedButton = document.getElementById("clearCompleted");
  const progressBar = document.getElementById("progressBar");
  const progressText = document.getElementById("progressText");
  const totalCount = document.getElementById("totalCount");
  const activeCount = document.getElementById("activeCount");
  const overdueCount = document.getElementById("overdueCount");
  const completedCount = document.getElementById("completedCount");
  const filterButtons = Array.from(document.querySelectorAll("[data-filter]"));

  let filter = "all";
  let storageAvailable = true;
  let tasks = loadTasks();

  function localDateString(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return year + "-" + month + "-" + day;
  }

  function dateDiffDays(dateString) {
    const parts = dateString.split("-").map(Number);
    const due = Date.UTC(parts[0], parts[1] - 1, parts[2]);
    const todayParts = localDateString().split("-").map(Number);
    const today = Date.UTC(todayParts[0], todayParts[1] - 1, todayParts[2]);
    return Math.round((due - today) / 86400000);
  }

  function isValidDateString(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parts = value.split("-").map(Number);
    const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    return date.getUTCFullYear() === parts[0] && date.getUTCMonth() === parts[1] - 1 && date.getUTCDate() === parts[2];
  }

  function loadTasks() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(task =>
        task && typeof task.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(task.id) &&
        typeof task.name === "string" && task.name.trim() &&
        Array.from(task.name.trim()).length <= 160 &&
        isValidDateString(task.dueDate) &&
        typeof task.done === "boolean" &&
        (task.status === "todo" || task.status === "doing") &&
        Number.isSafeInteger(task.createdAt) && task.createdAt >= 0 &&
        (task.note == null || (typeof task.note === "string" && Array.from(task.note).length <= 500))
      ).map(task => ({
        id: task.id,
        name: task.name.trim(),
        dueDate: task.dueDate,
        note: typeof task.note === "string" ? task.note : "",
        done: task.done,
        status: task.done ? "todo" : task.status,
        createdAt: task.createdAt
      }));
    } catch (_) {
      storageAvailable = false;
      return [];
    }
  }

  function saveTasks() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
      storageAvailable = true;
      return true;
    } catch (_) {
      storageAvailable = false;
      return false;
    }
  }

  function setMessage(message) {
    statusMessage.textContent = message;
  }

  function dueLabel(task) {
    if (task.done) return { text: "完了", className: "done" };
    const diff = dateDiffDays(task.dueDate);
    if (diff < 0) return { text: "期限超過", className: "overdue" };
    if (diff === 0) return { text: "今日まで", className: "today" };
    if (diff === 1) return { text: "明日まで", className: "today" };
    return { text: diff + "日後", className: "" };
  }

  function formatDate(dateString) {
    const parts = dateString.split("-").map(Number);
    return parts[0] + "年" + parts[1] + "月" + parts[2] + "日";
  }

  function createTaskElement(task) {
    const li = document.createElement("li");
    li.dataset.taskId = task.id;
    const article = document.createElement("article");
    article.className = "task-card";
    if (task.done) article.classList.add("completed");

    const top = document.createElement("div");
    top.className = "task-top";
    const title = document.createElement("h3");
    title.className = "task-title";
    title.textContent = task.name;
    top.appendChild(title);

    const meta = document.createElement("div");
    meta.className = "task-meta";
    const due = document.createElement("span");
    due.textContent = "期限：" + formatDate(task.dueDate);
    meta.appendChild(due);
    const pill = document.createElement("span");
    const dueInfo = dueLabel(task);
    pill.className = "pill" + (dueInfo.className ? " " + dueInfo.className : "");
    pill.textContent = dueInfo.text;
    meta.appendChild(pill);
    top.appendChild(meta);
    article.appendChild(top);

    if (task.note) {
      const note = document.createElement("p");
      note.className = "task-note";
      note.textContent = task.note;
      article.appendChild(note);
    }

    const controls = document.createElement("div");
    controls.className = "task-controls";

    const doneLabel = document.createElement("label");
    doneLabel.className = "done-control";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "task-done";
    checkbox.checked = task.done;
    checkbox.setAttribute("aria-label", task.name + (task.done ? "は完了済み" : "を完了にする"));
    doneLabel.appendChild(checkbox);
    const doneText = document.createElement("span");
    doneText.textContent = "完了";
    doneLabel.appendChild(doneText);
    controls.appendChild(doneLabel);

    const statusWrap = document.createElement("div");
    statusWrap.className = "status-control";
    const statusLabel = document.createElement("label");
    statusLabel.textContent = "進行状況";
    const select = document.createElement("select");
    select.id = "task-" + task.id + "-status";
    statusLabel.htmlFor = select.id;
    select.className = "task-status";
    select.setAttribute("aria-label", task.name + "の進行状況");
    const options = [
      { value: "todo", text: "未着手" },
      { value: "doing", text: "進行中" }
    ];
    for (const optionData of options) {
      const option = document.createElement("option");
      option.value = optionData.value;
      option.textContent = optionData.text;
      select.appendChild(option);
    }
    select.value = task.status;
    select.disabled = task.done;
    statusWrap.appendChild(statusLabel);
    statusWrap.appendChild(select);
    controls.appendChild(statusWrap);

    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "secondary delete";
    deleteButton.dataset.action = "delete";
    deleteButton.textContent = "削除";
    deleteButton.setAttribute("aria-label", task.name + "を削除");
    controls.appendChild(deleteButton);

    article.appendChild(controls);
    li.appendChild(article);
    return li;
  }

  function matchesFilter(task) {
    if (filter === "active") return !task.done;
    if (filter === "done") return task.done;
    if (filter === "overdue") return !task.done && task.dueDate < localDateString();
    return true;
  }

  function render() {
    const total = tasks.length;
    const completed = tasks.filter(task => task.done).length;
    const active = total - completed;
    const overdue = tasks.filter(task => !task.done && task.dueDate < localDateString()).length;

    totalCount.textContent = String(total);
    activeCount.textContent = String(active);
    overdueCount.textContent = String(overdue);
    completedCount.textContent = String(completed);
    progressBar.max = Math.max(total, 1);
    progressBar.value = completed;
    progressBar.setAttribute("aria-valuenow", String(completed));
    progressBar.setAttribute("aria-valuemin", "0");
    progressBar.setAttribute("aria-valuemax", String(Math.max(total, 1)));
    progressText.textContent = total === 0 ? "0%" : Math.round(completed / total * 100) + "%";

    clearCompletedButton.disabled = completed === 0;
    list.replaceChildren();
    const visible = tasks.filter(matchesFilter).sort((a, b) =>
      a.dueDate.localeCompare(b.dueDate) || a.createdAt - b.createdAt
    );
    for (const task of visible) list.appendChild(createTaskElement(task));

    emptyMessage.hidden = visible.length > 0;
    if (visible.length === 0) {
      emptyMessage.textContent = total === 0
        ? "まだ項目がありません。上のフォームから追加できます。"
        : "この条件に合う項目はありません。";
    }

    filterButtons.forEach(button => {
      button.setAttribute("aria-pressed", String(button.dataset.filter === filter));
    });
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    const name = nameInput.value.trim();
    const dueDate = dueInput.value;
    const note = noteInput.value.trim();
    if (!name || !dueDate) {
      setMessage("やることと期限を入力してください。");
      return;
    }

    const id = typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : String(Date.now()) + "-" + Math.random().toString(16).slice(2);
    tasks.push({ id, name, dueDate, note, done: false, status: "todo", createdAt: Date.now() });
    const saved = saveTasks();
    form.reset();
    dueInput.value = localDateString();
    render();
    setMessage(saved ? "追加しました。" : "追加しましたが、ブラウザ内保存に失敗しました。");
    nameInput.focus();
  });

  list.addEventListener("change", event => {
    const item = event.target.closest("li[data-task-id]");
    if (!item) return;
    const task = tasks.find(entry => entry.id === item.dataset.taskId);
    if (!task) return;

    if (event.target.matches(".task-done")) {
      task.done = event.target.checked;
      if (!task.done && task.status !== "doing") task.status = "todo";
    } else if (event.target.matches(".task-status") && !task.done) {
      task.status = event.target.value === "doing" ? "doing" : "todo";
    } else {
      return;
    }
    const saved = saveTasks();
    render();
    setMessage(saved ? "更新しました。" : "更新しましたが、ブラウザ内保存に失敗しました。");
  });

  list.addEventListener("click", event => {
    const button = event.target.closest("[data-action='delete']");
    if (!button) return;
    const item = button.closest("li[data-task-id]");
    if (!item) return;
    const task = tasks.find(entry => entry.id === item.dataset.taskId);
    if (!task) return;
    if (!window.confirm("「" + task.name + "」を削除しますか？")) return;
    tasks = tasks.filter(entry => entry.id !== item.dataset.taskId);
    const saved = saveTasks();
    render();
    setMessage(saved ? "削除しました。" : "削除しましたが、ブラウザ内保存に失敗しました。");
  });

  filterButtons.forEach(button => {
    button.addEventListener("click", () => {
      filter = button.dataset.filter;
      render();
    });
  });

  clearCompletedButton.addEventListener("click", () => {
    const completed = tasks.filter(task => task.done).length;
    if (completed === 0) return;
    if (!window.confirm("完了済みの項目を " + completed + " 件削除しますか？")) return;
    tasks = tasks.filter(task => !task.done);
    const saved = saveTasks();
    render();
    setMessage(saved ? "完了済みを削除しました。" : "削除しましたが、ブラウザ内保存に失敗しました。");
  });

  dueInput.value = localDateString();
  render();
  if (!storageAvailable) setMessage("保存データを読み込めませんでした。新しい項目は保存できない可能性があります。");
})();
