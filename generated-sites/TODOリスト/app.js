(() => {
  "use strict";

  const STORAGE_KEY = "mhn.todo-list.v1";
  const MAX_TASKS = 1111;
  const PAGE_SIZE = 1000;
  const SUPABASE_URL = "https://ewiurxmmomtcjfvjfpus.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_nvWYS-dOfApdIClbRV0A1Q_9UgaPM90";
  const SELECT_COLUMNS = "id,user_id,title,due_date,status,note,created_at,updated_at";
  const $ = (id) => document.getElementById(id);

  const form = $("taskForm");
  const list = $("taskList");
  const empty = $("emptyState");
  const message = $("statusMessage");
  const filterButtons = [...document.querySelectorAll("[data-filter]")];
  const stateLabels = { todo: "未着手", doing: "進行中", done: "完了" };

  let tasks = loadLocalTasks();
  let activeFilter = "all";
  let editingId = null;
  let supabaseClient = null;
  let currentUser = null;
  let storageMode = "initializing";
  let busy = false;
  let sessionRevision = 0;

  function setMessage(value) {
    message.textContent = value || "";
  }

  function validTask(task) {
    return Boolean(task &&
      typeof task.id === "string" &&
      typeof task.title === "string" &&
      task.title.trim().length > 0 &&
      task.title.length <= 120 &&
      typeof task.due === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(task.due) &&
      ["todo", "doing", "done"].includes(task.status) &&
      typeof task.note === "string" &&
      task.note.length <= 400 &&
      Number.isFinite(task.createdAt));
  }

  function loadLocalTasks() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(validTask);
    } catch (_) {
      return [];
    }
  }

  function saveLocalTasks(nextTasks = tasks) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(nextTasks));
      return true;
    } catch (_) {
      setMessage("ブラウザへの保存に失敗しました。保存容量や設定を確認してください。");
      return false;
    }
  }

  function toTask(row) {
    const parsedTime = Date.parse(row.created_at);
    return {
      id: row.id,
      title: row.title,
      due: row.due_date,
      status: row.status,
      note: row.note || "",
      createdAt: Number.isFinite(parsedTime) ? parsedTime : Date.now()
    };
  }

  async function loadCloudTasks(userId) {
    const rows = [];
    for (let offset = 0; offset < MAX_TASKS; offset += PAGE_SIZE) {
      const end = Math.min(offset + PAGE_SIZE - 1, MAX_TASKS - 1);
      const result = await supabaseClient
        .from("todo_tasks")
        .select(SELECT_COLUMNS)
        .eq("user_id", userId)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(offset, end);

      if (result.error) throw result.error;
      const page = result.data || [];
      rows.push(...page);
      if (page.length < PAGE_SIZE) break;
    }
    return rows.slice(0, MAX_TASKS).map(toTask);
  }

  function formatError(error) {
    const text = String(error && error.message || "");
    const code = String(error && error.code || "");
    if (text.includes("TODO_TASK_LIMIT_REACHED")) {
      return "アカウントに保存できるタスクは最大1,111件です。";
    }
    if (text.includes("TODO_TASK_OWNER_IMMUTABLE")) {
      return "タスクの所有者は変更できません。";
    }
    if (code === "23514") {
      return "入力内容が保存ルールに合っていません。文字数や期限を確認してください。";
    }
    if (code === "23505") {
      return "同じタスクがすでに登録されているようです。一覧を再読み込みしてください。";
    }
    if (code === "PGRST116") {
      return "対象のタスクが見つかりません。";
    }
    if (/Invalid JWT|JWT expired|not authenticated/i.test(text)) {
      return "ログイン状態を確認できません。MHNに再ログインしてください。";
    }
    return "保存できませんでした。ネットワークを確認して、もう一度お試しください。";
  }

  function todayString() {
    const now = new Date();
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }

  function formatDate(value) {
    const parts = value.split("-").map(Number);
    return new Intl.DateTimeFormat("ja-JP", {
      year: "numeric",
      month: "long",
      day: "numeric"
    }).format(new Date(parts[0], parts[1] - 1, parts[2]));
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

  function guestSignature(guestTasks, cloudCount) {
    const raw = JSON.stringify(guestTasks) + ":" + cloudCount;
    let hash = 2166136261;
    for (let i = 0; i < raw.length; i += 1) {
      hash ^= raw.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return guestTasks.length + ":" + (hash >>> 0).toString(16);
  }

  function dismissedImportKey(userId) {
    return "mhn.todo-list.import-dismissed.v1." + userId;
  }

  function openImportPrompt() {
    const guestTasks = loadLocalTasks();
    if (!currentUser || guestTasks.length === 0) return;

    const key = dismissedImportKey(currentUser.id);
    const signature = guestSignature(guestTasks, tasks.length);
    try {
      if (window.localStorage.getItem(key) === signature) return;
    } catch (_) {}

    const cloudIds = new Set(tasks.map((task) => task.id));
    const pending = guestTasks.filter((task) => !cloudIds.has(task.id));
    const duplicateCount = guestTasks.length - pending.length;
    const fits = tasks.length + pending.length <= MAX_TASKS;

    $("importSummary").textContent = pending.length
      ? "このブラウザには " + guestTasks.length + " 件あります。新規取り込み対象は " +
        pending.length + " 件です。" + (duplicateCount ? "（うち " + duplicateCount + " 件はアカウント側にも同じIDがあります）" : "")
      : "このブラウザのタスクはすべてアカウント側に登録済みです。重複を整理できます。";

    $("importCapacity").textContent = fits
      ? "現在のアカウント保存数：" + tasks.length + " / " + MAX_TASKS + " 件"
      : "取り込むと1,111件を超えるため実行できません。アカウント側またはブラウザ側のタスクを整理してください。";

    $("importTasksButton").disabled = !fits;
    const dialog = $("importDialog");
    if (!dialog.open) dialog.showModal();
    dialog.dataset.signature = signature;
  }

  function updateAccountDisplay() {
    const isSignedIn = Boolean(currentUser);
    $("accountState").textContent = isSignedIn
      ? "MHNアカウントでログイン中"
      : storageMode === "initializing" ? "ログイン状態を確認中…" : "ゲスト利用中";

    let storageText;
    if (storageMode === "initializing") {
      storageText = "MHNのログイン状態を確認しています…";
    } else if (storageMode === "loading") {
      storageText = "Supabaseからアカウントのタスクを読み込んでいます…";
    } else if (storageMode === "cloud") {
      storageText = "保存先：MHNクラウド（このアカウント専用） · " + tasks.length + " / " + MAX_TASKS + " 件";
    } else if (storageMode === "error") {
      storageText = "アカウントの保存先を確認できないため、編集を停止しています。";
    } else if (storageMode === "guest") {
      storageText = "保存先：このブラウザ（localStorage） · 他の端末とは同期されません。";
    } else {
      storageText = "認証ライブラリを読み込めません。ページを再読み込みしてください。";
    }

    $("storageState").textContent = storageText;
    $("saveHint").textContent = storageMode === "cloud"
      ? "MHNアカウントに自動保存されます。"
      : storageMode === "guest"
        ? "このブラウザのlocalStorageに保存されます。"
        : "保存先を確認できるまで編集はできません。";
    $("storageFootnote").textContent = storageMode === "cloud"
      ? "ログイン中のタスクはアカウントに保存されます。ログアウトすると、このブラウザ用のタスクに切り替わります。"
      : "未ログイン時はこのブラウザに保存されます。ログインするとアカウント別のクラウド保存に切り替わります。";

    $("accountLink").textContent = isSignedIn ? "アカウント設定" : "ログイン / アカウント";
    $("logoutButton").hidden = !isSignedIn;
    $("retrySyncButton").hidden = storageMode !== "error";
  }

  function updateControls() {
    const ready = storageMode === "guest" || storageMode === "cloud";
    const disabled = !ready || busy;
    form.querySelectorAll("input, select, textarea").forEach((control) => {
      control.disabled = disabled;
    });
    const addButton = form.querySelector('button[type="submit"]');
    addButton.disabled = disabled || (storageMode === "cloud" && tasks.length >= MAX_TASKS);
    $("editForm").querySelectorAll("input, select, textarea, button").forEach((control) => {
      control.disabled = disabled;
    });
    list.querySelectorAll("button").forEach((button) => {
      button.disabled = disabled;
    });
    $("sortOrder").disabled = false;
    filterButtons.forEach((button) => { button.disabled = false; });
    $("logoutButton").disabled = !currentUser || busy;
    $("retrySyncButton").disabled = busy;
    $("skipImportButton").disabled = busy;
    $("importTasksButton").disabled = busy || $("importTasksButton").disabled;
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

    const visible = tasks.filter((task) =>
      activeFilter === "all" || task.status === activeFilter
    );
    if ($("sortOrder").value === "created") {
      visible.sort((a, b) => b.createdAt - a.createdAt);
    } else {
      visible.sort((a, b) => a.due.localeCompare(b.due) || a.createdAt - b.createdAt);
    }

    list.replaceChildren();
    empty.hidden = visible.length !== 0;
    if (storageMode === "error") {
      empty.querySelector("strong").textContent = "アカウントのデータを読み込めません";
      empty.querySelector("p").textContent = "再接続するまで、タスクの編集は停止しています。";
    } else if (tasks.length === 0) {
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
      else if (task.status !== "done" && task.due === todayString()) {
        badges.append(makeBadge("今日まで", "doing"));
      }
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

    updateAccountDisplay();
    updateControls();
  }

  async function syncSession(session) {
    const nextUser = session && session.user ? session.user : null;

    if (!nextUser) {
      if (!currentUser && storageMode === "guest") return;
      sessionRevision += 1;
      currentUser = null;
      storageMode = "guest";
      tasks = loadLocalTasks();
      render();
      setMessage("ゲスト用のブラウザ保存に切り替えました。");
      return;
    }

    if (currentUser && currentUser.id === nextUser.id &&
        (storageMode === "cloud" || storageMode === "loading")) {
      return;
    }

    const revision = ++sessionRevision;
    currentUser = nextUser;
    storageMode = "loading";
    render();
    setMessage("アカウントのタスクを確認しています…");

    try {
      const remoteTasks = await loadCloudTasks(nextUser.id);
      if (revision !== sessionRevision) return;
      tasks = remoteTasks;
      storageMode = "cloud";
      render();
      setMessage("MHNアカウントのタスクを読み込みました。");
      openImportPrompt();
    } catch (error) {
      if (revision !== sessionRevision) return;
      storageMode = "error";
      tasks = [];
      render();
      setMessage(formatError(error) + "「再接続」を押してください。");
    }
  }

  async function addTask(task) {
    if (busy || (storageMode !== "guest" && storageMode !== "cloud")) return false;
    if (storageMode === "cloud" && tasks.length >= MAX_TASKS) {
      setMessage("アカウントに保存できるタスクは最大1,111件です。");
      return false;
    }

    if (storageMode === "guest") {
      tasks.push(task);
      if (!saveLocalTasks()) {
        tasks.pop();
        render();
        return false;
      }
      render();
      setMessage("このブラウザに保存しました。");
      return true;
    }

    busy = true;
    render();
    try {
      const userId = currentUser.id;
      const result = await supabaseClient.from("todo_tasks").insert({
        id: task.id,
        user_id: userId,
        title: task.title,
        due_date: task.due,
        status: task.status,
        note: task.note,
        created_at: new Date(task.createdAt).toISOString()
      }).select(SELECT_COLUMNS).single();
      if (result.error) throw result.error;
      if (!currentUser || currentUser.id !== userId || storageMode !== "cloud") return false;
      tasks.push(toTask(result.data));
      setMessage("MHNアカウントに保存しました。");
      return true;
    } catch (error) {
      setMessage(formatError(error));
      return false;
    } finally {
      busy = false;
      render();
    }
  }

  async function updateTask(id, changes) {
    if (busy || (storageMode !== "guest" && storageMode !== "cloud")) return false;
    if (storageMode === "guest") {
      const previous = tasks;
      tasks = tasks.map((task) => task.id === id ? { ...task, ...changes } : task);
      if (!saveLocalTasks()) {
        tasks = previous;
        render();
        return false;
      }
      render();
      setMessage("このブラウザに保存しました。");
      return true;
    }

    busy = true;
    render();
    try {
      const userId = currentUser.id;
      const databaseChanges = { ...changes };
      if (Object.prototype.hasOwnProperty.call(databaseChanges, "due")) {
        databaseChanges.due_date = databaseChanges.due;
        delete databaseChanges.due;
      }
      const result = await supabaseClient.from("todo_tasks")
        .update(databaseChanges)
        .eq("id", id)
        .eq("user_id", userId)
        .select(SELECT_COLUMNS)
        .maybeSingle();
      if (result.error) throw result.error;
      if (!result.data) throw new Error("TODO_TASK_NOT_FOUND");
      if (!currentUser || currentUser.id !== userId || storageMode !== "cloud") return false;
      const updated = toTask(result.data);
      tasks = tasks.map((task) => task.id === id ? updated : task);
      setMessage("変更をMHNアカウントに保存しました。");
      return true;
    } catch (error) {
      setMessage(formatError(error));
      return false;
    } finally {
      busy = false;
      render();
    }
  }

  async function updateStatus(id, status) {
    await updateTask(id, { status });
  }

  async function removeTask(id) {
    const task = tasks.find((item) => item.id === id);
    if (!task || busy || !window.confirm("「" + task.title + "」を削除しますか？")) return;

    if (storageMode === "guest") {
      const previous = tasks;
      tasks = tasks.filter((item) => item.id !== id);
      if (!saveLocalTasks()) {
        tasks = previous;
        render();
        return;
      }
      render();
      setMessage("タスクを削除しました。");
      return;
    }

    if (storageMode !== "cloud") return;
    busy = true;
    render();
    try {
      const userId = currentUser.id;
      const result = await supabaseClient.from("todo_tasks")
        .delete()
        .eq("id", id)
        .eq("user_id", userId)
        .select("id")
        .maybeSingle();
      if (result.error) throw result.error;
      if (!result.data) throw new Error("TODO_TASK_NOT_FOUND");
      if (!currentUser || currentUser.id !== userId || storageMode !== "cloud") return;
      tasks = tasks.filter((item) => item.id !== id);
      setMessage("タスクをアカウントから削除しました。");
    } catch (error) {
      setMessage(formatError(error));
    } finally {
      busy = false;
      render();
    }
  }

  function openEdit(id) {
    if (busy || (storageMode !== "guest" && storageMode !== "cloud")) return;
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

  async function importGuestTasks() {
    if (busy || storageMode !== "cloud" || !currentUser) return;
    const userId = currentUser.id;
    const guestTasks = loadLocalTasks();
    const cloudIds = new Set(tasks.map((task) => task.id));
    const pending = guestTasks.filter((task) => !cloudIds.has(task.id));

    if (tasks.length + pending.length > MAX_TASKS) {
      setMessage("取り込むと1,111件を超えるため、先にタスクを整理してください。");
      return;
    }

    busy = true;
    updateControls();
    $("importTasksButton").disabled = true;
    $("skipImportButton").disabled = true;
    let completed = new Set(guestTasks.filter((task) => cloudIds.has(task.id)).map((task) => task.id));
    let failure = null;

    try {
      for (const task of pending) {
        if (!currentUser || currentUser.id !== userId || storageMode !== "cloud") {
          failure = new Error("AUTHENTICATION_CHANGED");
          break;
        }
        const result = await supabaseClient.from("todo_tasks").insert({
          id: task.id,
          user_id: userId,
          title: task.title,
          due_date: task.due,
          status: task.status,
          note: task.note,
          created_at: new Date(task.createdAt).toISOString()
        });
        if (result.error) {
          failure = result.error;
          break;
        }
        completed.add(task.id);
      }

      const remaining = guestTasks.filter((task) => !completed.has(task.id));
      const localSaved = saveLocalTasks(remaining);

      if (currentUser && currentUser.id === userId && storageMode === "cloud") {
        tasks = await loadCloudTasks(userId);
      }

      $("importDialog").close();
      if (!localSaved) {
        setMessage("クラウドへの取り込みは進みましたが、ブラウザ側の重複整理に失敗しました。ブラウザ保存は残っています。");
      } else if (failure) {
        setMessage(completed.size + "件を取り込みました。残り " + remaining.length + " 件はブラウザに残しました。" + formatError(failure));
      } else {
        setMessage(completed.size + "件をMHNアカウントへ取り込みました。");
      }
    } catch (error) {
      if (currentUser && currentUser.id === userId) {
        storageMode = "error";
        tasks = [];
      }
      $("importDialog").close();
      setMessage("取り込み処理中に問題が起きました。取り込み済み分はアカウント側、未取り込み分はブラウザ側に残っています。再接続して確認してください。" + formatError(error));
    } finally {
      busy = false;
      render();
    }
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const title = $("taskTitle").value.trim();
    const due = $("taskDue").value;
    const status = $("taskStatus").value;
    const note = $("taskNote").value.trim();

    if (!title || title.length > 120 || !due || !["todo", "doing", "done"].includes(status) || note.length > 400) {
      setMessage("やること・期限・進捗を確認してください。");
      return;
    }

    const task = {
      id: crypto.randomUUID(),
      title,
      due,
      status,
      note,
      createdAt: Date.now()
    };
    const saved = await addTask(task);
    if (saved) {
      form.reset();
      $("taskStatus").value = "todo";
      $("taskTitle").focus();
    }
  });

  $("editForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const title = $("editTitle").value.trim();
    const due = $("editDue").value;
    const status = $("editStatus").value;
    const note = $("editNote").value.trim();
    if (!editingId || !title || title.length > 120 || !due ||
        !["todo", "doing", "done"].includes(status) || note.length > 400) {
      setMessage("入力内容を確認してください。");
      return;
    }
    const saved = await updateTask(editingId, { title, due, status, note });
    if (saved) {
      $("editDialog").close();
      editingId = null;
    }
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

  $("logoutButton").addEventListener("click", async () => {
    if (!supabaseClient || !currentUser) return;
    $("logoutButton").disabled = true;
    const result = await supabaseClient.auth.signOut();
    if (result.error) {
      $("logoutButton").disabled = false;
      setMessage("ログアウトできませんでした。ネットワークを確認してください。");
    }
  });

  $("retrySyncButton").addEventListener("click", async () => {
    if (!supabaseClient) {
      window.location.reload();
      return;
    }
    $("retrySyncButton").disabled = true;
    const result = await supabaseClient.auth.getSession();
    if (result.error) {
      setMessage("ログイン状態を再確認できませんでした。");
      $("retrySyncButton").disabled = false;
      return;
    }
    await syncSession(result.data.session);
  });

  $("skipImportButton").addEventListener("click", () => {
    if (currentUser) {
      try {
        window.localStorage.setItem(
          dismissedImportKey(currentUser.id),
          $("importDialog").dataset.signature || ""
        );
      } catch (_) {}
    }
    $("importDialog").close();
    setMessage("ブラウザ側のタスクはそのまま残しました。ログアウトすると再び表示されます。");
  });

  $("importTasksButton").addEventListener("click", importGuestTasks);

  function initializeAuth() {
    if (!window.supabase || typeof window.supabase.createClient !== "function") {
      storageMode = "error";
      render();
      setMessage("Supabase認証ライブラリを読み込めません。ページを再読み込みしてください。");
      return;
    }

    supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });

    supabaseClient.auth.onAuthStateChange((_event, session) => {
      window.setTimeout(() => { void syncSession(session); }, 0);
    });

    supabaseClient.auth.getSession().then(({ data, error }) => {
      if (error) {
        storageMode = "error";
        render();
        setMessage("ログイン状態を確認できません。再接続してください。");
        return;
      }
      void syncSession(data && data.session ? data.session : null);
    });
  }

  render();
  initializeAuth();
})();