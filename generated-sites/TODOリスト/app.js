(() => {
  "use strict";
  const STORAGE_KEY = "mhn.todo-list.v1";
  const $ = (id) => document.getElementById(id);
  const form = $("taskForm");
  const list = $("taskList");
  const empty = $("emptyState");
  const message = $("statusMessage");
  const filterButtons = [...document.querySelectorAll("[data-filter]")];
  const stateLabels = { todo: "未着手", doing: "進行中", done: "完了" };
  let tasks = loadTasks();
  let activeFilter = "all";
  let editingId = null;

  function loadTasks() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((task) =>
        task && typeof task.id === "string" &&
        typeof task.title === "string" && task.title.length > 0 && task.title.length <= 120 &&
        typeof task.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(task.due) &&
        ["todo", "doing", "done"].includes(task.status) &&
        typeof task.note === "string" && task.note.length <= 400 &&
        Number.isFinite(task.createdAt)
      );
    } catch {
      return [];
    }
  }

  function saveTasks() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
      message.textContent = "このブラウザに保存しました。";
      return true;
    } catch {
      message.textContent = "保存できませんでした。ブラウザの保存容量や設定を確認してください。";
      return false;
    }
  }

  function todayString() {
    const now = new Date();
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }

  function formatDate(value) {
    const parts = value.split("-").map(Number);
    return new Intl.DateTimeFormat("ja-JP", { year: "numeric", month: "long", day: "numeric" })
      .format(new Date(parts[0], parts[1] - 1, parts[2]));
  }

  function isOverdue(task) {
    return task.status !== "done" && task.due < todayString();
  }

  function makeBadge(label, className) {
    const badge = document.createElement("span");
    badge.className = "badge" + (className ? " " + className : "");
    badge.textContent = label;
    return badge;
  }

  function makeButton(label, className, action, id) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = label;
    button.addEventListener("click", () => action(id));
    return button;
  }

  function render() {
    const total = tasks.length;
    const done = tasks.filter((task) => task.status === "done").length;
    const doing = tasks.filter((task) => task.status === "doing").length;
    const todo = total - done - doing;
    const overdue = tasks.filter(isOverdue).length;
    const percent = total ? Math.round(done / total * 100) : 0;
    $("totalCount").textContent = String(total);
    $("todoCount").textContent = String(todo);
    $("doingCount").textContent = String(doing);
    $("doneCount").textContent = String(done);
    $("progressFill").style.width = percent + "%";
    $("progressPercent").textContent = percent + "%";
    $("progressCaption").textContent = total
      ? done + " / " + total + " 件完了 · 期限超過 " + overdue + " 件"
      : "タスクを追加すると進捗が表示されます。";

    const visible = tasks.filter((task) => activeFilter === "all" || task.status === activeFilter);
    visible.sort((a, b) => activeFilter === "all" || activeFilter === "todo" || activeFilter === "doing"
      ? a.due.localeCompare(b.due) || a.createdAt - b.createdAt
      : b.createdAt - a.createdAt);
    if ($("sortOrder").value === "created") visible.sort((a, b) => b.createdAt - a.createdAt);
    list.replaceChildren();
    empty.hidden = visible.length !== 0;
    if (tasks.length === 0) {
      empty.querySelector("strong").textContent = "まだタスクがありません";
      empty.querySelector("p").textContent = "上のフォームから、最初のやることを追加してみよう。";
    } else if (visible.length === 0) {
      empty.querySelector("strong").textContent = "該当するタスクがありません";
      empty.querySelector("p").textContent = "別の絞り込み条件を選んでください。";
    }

    for (const task of visible) {
      const item = document.createElement("li");
      item.className = "task-card" + (task.status === "done" ? " is-done" : "");
      const main = document.createElement("div");
      main.className = "task-main";
      const title = document.createElement("div");
      title.className = "task-title";
      title.textContent = task.title;
      const due = document.createElement("time");
      due.className = "task-date";
      due.dateTime = task.due;
      due.textContent = "期限：" + formatDate(task.due);
      main.append(title, due);
      item.append(main);

      const badges = document.createElement("div");
      badges.className = "task-badges";
      badges.append(makeBadge(stateLabels[task.status], task.status));
      if (isOverdue(task)) badges.append(makeBadge("期限超過", "overdue"));
      else if (task.status !== "done" && task.due === todayString()) badges.append(makeBadge("今日まで", "doing"));
      item.append(badges);

      if (task.note) {
        const note = document.createElement("p");
        note.className = "task-note";
        note.textContent = task.note;
        item.append(note);
      }

      const actions = document.createElement("div");
      actions.className = "task-actions";
      if (task.status !== "done") {
        actions.append(makeButton("✓ 完了にする", "complete", (id) => updateStatus(id, "done"), task.id));
      } else {
        actions.append(makeButton("未完了に戻す", "", (id) => updateStatus(id, "todo"), task.id));
      }
      actions.append(makeButton("編集", "", openEdit, task.id));
      actions.append(makeButton("削除", "remove", removeTask, task.id));
      item.append(actions);
      list.append(item);
    }
  }

  function updateStatus(id, status) {
    tasks = tasks.map((task) => task.id === id ? { ...task, status } : task);
    saveTasks();
    render();
  }

  function removeTask(id) {
    const task = tasks.find((item) => item.id === id);
    if (!task || !window.confirm("「" + task.title + "」を削除しますか？")) return;
    tasks = tasks.filter((item) => item.id !== id);
    saveTasks();
    render();
  }

  function openEdit(id) {
    const task = tasks.find((item) => item.id === id);
    if (!task) return;
    editingId = id;
    $("editTitle").value = task.title;
    $("editDue").value = task.due;
    $("editStatus").value = task.status;
    $("editNote").value = task.note;
    $("editDialog").showModal();
    $("editTitle").focus();
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const title = $("taskTitle").value.trim();
    const due = $("taskDue").value;
    const status = $("taskStatus").value;
    const note = $("taskNote").value.trim();
    if (!title || !due || !["todo", "doing", "done"].includes(status)) {
      message.textContent = "やること・期限・進捗を確認してください。";
      return;
    }
    tasks.push({ id: crypto.randomUUID(), title, due, status, note, createdAt: Date.now() });
    saveTasks();
    form.reset();
    $("taskStatus").value = "todo";
    $("taskTitle").focus();
    render();
  });

  $("editForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const title = $("editTitle").value.trim();
    const due = $("editDue").value;
    const status = $("editStatus").value;
    const note = $("editNote").value.trim();
    if (!editingId || !title || !due || !["todo", "doing", "done"].includes(status)) return;
    tasks = tasks.map((task) => task.id === editingId
      ? { ...task, title, due, status, note }
      : task);
    saveTasks();
    $("editDialog").close();
    editingId = null;
    render();
  });

  $("cancelEdit").addEventListener("click", () => {
    $("editDialog").close();
    editingId = null;
  });
  $("sortOrder").addEventListener("change", render);
  filterButtons.forEach((button) => button.addEventListener("click", () => {
    activeFilter = button.dataset.filter;
    filterButtons.forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
    render();
  }));

  render();
})();