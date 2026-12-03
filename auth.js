(() => {
  "use strict";
  const status = document.getElementById("status");
  const form = document.getElementById("authForm");
  const submitButton = document.getElementById("submitButton");
  const loginTab = document.getElementById("loginTab");
  const signupTab = document.getElementById("signupTab");
  const displayName = document.getElementById("displayName");
  const password = document.getElementById("password");
  const authPanel = document.getElementById("authPanel");
  const accountPanel = document.getElementById("accountPanel");
  const accountEmail = document.getElementById("accountEmail");
  const accountName = document.getElementById("accountName");
  const logoutButton = document.getElementById("logoutButton");
  const boardSettingsForm = document.getElementById("boardSettingsForm");
  const boardDisplayName = document.getElementById("boardDisplayName");
  const boardOpNameStyle = document.getElementById("boardOpNameStyle");
  const boardReplyNameStyle = document.getElementById("boardReplyNameStyle");
  const boardNameStyleHint = document.getElementById("boardNameStyleHint");
  const saveBoardSettingsButton = document.getElementById("saveBoardSettingsButton");

  const SUPABASE_URL = "https://ewiurxmmomtcjfvjfpus.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_nvWYS-dOfApdIClbRV0A1Q_9UgaPM90";
  let mode = "login";
  let supabase;
  let activeUser = null;
  let activeProfile = null;

  function say(message) { status.textContent = message; }
  function setBusy(busy) {
    submitButton.disabled = busy;
    loginTab.disabled = busy;
    signupTab.disabled = busy;
  }
  function setMode(nextMode) {
    mode = nextMode;
    const signup = mode === "signup";
    loginTab.setAttribute("aria-pressed", String(!signup));
    signupTab.setAttribute("aria-pressed", String(signup));
    submitButton.textContent = signup ? "確認メールを送って新規登録" : "ログイン";
    displayName.required = false;
    displayName.closest(".field").hidden = !signup;
    password.autocomplete = signup ? "new-password" : "current-password";
    say("");
  }
  function setStyleHint() {
    const op = boardOpNameStyle.value;
    const reply = boardReplyNameStyle.value;
    const describe = (value) => value === "nickname" ? "ニックネーム" :
      value === "op_star" ? "風吹けば名無し★" : "風吹けば名無し";
    boardNameStyleHint.textContent =
      "スレ主のとき：" + describe(op) + " ／ スレ主ではないとき：" + describe(reply);
  }
  function showAccount(user) {
    activeUser = user || null;
    authPanel.hidden = Boolean(user);
    accountPanel.hidden = !user;
    if (!user) {
      activeProfile = null;
      return;
    }
    accountEmail.textContent = user.email || "メールアドレスは公開されていません";
  }
  async function loadBoardSettings(user) {
    if (!user) return;
    const result = await supabase.from("profiles")
      .select("display_name,ch31_op_name_style,ch31_reply_name_style")
      .eq("id", user.id).maybeSingle();
    if (result.error) {
      say("31chの表示設定を読み込めませんでした。");
      return;
    }
    activeProfile = result.data || {};
    const candidate = activeProfile.display_name || "";
    const name = typeof candidate === "string" && candidate.length <= 40 &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate.trim()) ? candidate.trim() : "";
    boardDisplayName.value = name;
    boardOpNameStyle.value = ["anonymous", "nickname", "op_star"].includes(activeProfile.ch31_op_name_style)
      ? activeProfile.ch31_op_name_style : "anonymous";
    boardReplyNameStyle.value = ["anonymous", "nickname"].includes(activeProfile.ch31_reply_name_style)
      ? activeProfile.ch31_reply_name_style : "anonymous";
    accountName.textContent = name ? "登録済みニックネーム: " + name : "ニックネームは未設定です";
    setStyleHint();
  }
  async function refreshAccount(user) {
    showAccount(user);
    if (user) await loadBoardSettings(user);
  }
  function explainError(error) {
    const message = String(error && error.message || "");
    if (/Invalid login credentials/i.test(message)) return "メールアドレスまたはパスワードが違います。";
    if (/Email not confirmed/i.test(message)) return "メールアドレスの確認がまだ完了していません。確認メールのリンクを開いてください。";
    if (/User already registered/i.test(message)) return "このメールアドレスは登録済みの可能性があります。ログインをお試しください。";
    if (/Password should be at least/i.test(message)) return "パスワードは8文字以上にしてください。";
    if (/redirect|callback/i.test(message)) return "認証後の戻り先URLがSupabaseの許可リストに登録されているか確認してください。";
    return "処理に失敗しました。入力内容とネットワークを確認して、もう一度お試しください。";
  }

  async function saveBoardSettings(event) {
    event.preventDefault();
    if (!activeUser || saveBoardSettingsButton.disabled) return;
    const name = boardDisplayName.value.normalize("NFC").trim();
    const opStyle = boardOpNameStyle.value;
    const replyStyle = boardReplyNameStyle.value;
    if (name.length > 40) {
      say("ニックネームは40文字以内にしてください。");
      return;
    }
    if (name && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(name)) {
      say("メールアドレスはニックネームに使用できません。");
      return;
    }
    if ((opStyle === "nickname" || replyStyle === "nickname") && !name) {
      say("ニックネーム表示を選ぶ場合は、ニックネームを入力してください。");
      boardDisplayName.focus();
      return;
    }
    saveBoardSettingsButton.disabled = true;
    say("表示設定を保存しています…");
    const result = await supabase.from("profiles")
      .update({ display_name: name || null, ch31_op_name_style: opStyle, ch31_reply_name_style: replyStyle })
      .eq("id", activeUser.id);
    saveBoardSettingsButton.disabled = false;
    if (result.error) {
      say("設定を保存できませんでした。再読み込みしてからお試しください。");
      return;
    }
    activeProfile = { display_name: name || null, ch31_op_name_style: opStyle, ch31_reply_name_style: replyStyle };
    accountName.textContent = name ? "登録済みニックネーム: " + name : "ニックネームは未設定です";
    setStyleHint();
    say("31chの表示設定を保存しました。次の投稿から反映されます。");
  }

  function init() {
    if (!window.supabase || typeof window.supabase.createClient !== "function") {
      say("認証ライブラリを読み込めませんでした。ネットワークを確認して再読み込みしてください。");
      setBusy(true);
      return;
    }
    supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submitButton.disabled) return;
      const email = document.getElementById("email").value.trim();
      const pass = password.value;
      setBusy(true);
      say(mode === "signup" ? "アカウントを作成しています…" : "ログインしています…");
      try {
        let result;
        if (mode === "signup") {
          const name = displayName.value.normalize("NFC").trim();
          if (name.length > 40 || (name && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(name))) {
            throw new Error("Invalid display name");
          }
          result = await supabase.auth.signUp({
            email,
            password: pass,
            options: {
              emailRedirectTo: window.location.href.split(/[?#]/)[0],
              data: name ? { display_name: name } : {}
            }
          });
          if (result.error) throw result.error;
          if (result.data.session) {
            await refreshAccount(result.data.user);
            say("登録できました。アカウント設定から31chの表示方法を選べます。");
          } else {
            say("確認メールを送信しました。メール内のリンクを開いて登録を完了してください。");
          }
        } else {
          result = await supabase.auth.signInWithPassword({ email, password: pass });
          if (result.error) throw result.error;
          await refreshAccount(result.data.user);
          say("ログインしました。31chの表示設定もここで変更できます。");
        }
      } catch (error) {
        say(error && error.message === "Invalid display name"
          ? "表示名は40文字以内にし、メールアドレスは使用しないでください。"
          : explainError(error));
      } finally {
        setBusy(false);
      }
    });

    boardSettingsForm.addEventListener("submit", saveBoardSettings);
    boardOpNameStyle.addEventListener("change", setStyleHint);
    boardReplyNameStyle.addEventListener("change", setStyleHint);
    logoutButton.addEventListener("click", async () => {
      logoutButton.disabled = true;
      try {
        const { error } = await supabase.auth.signOut();
        if (error) throw error;
        say("ログアウトしました。");
        showAccount(null);
      } catch (_) {
        say("ログアウトに失敗しました。ネットワークを確認してください。");
      } finally {
        logoutButton.disabled = false;
      }
    });

    loginTab.addEventListener("click", () => setMode("login"));
    signupTab.addEventListener("click", () => setMode("signup"));
    supabase.auth.onAuthStateChange((_event, session) => {
      window.setTimeout(() => { void refreshAccount(session ? session.user : null); }, 0);
    });
    supabase.auth.getSession().then(({ data, error }) => {
      if (error) say("ログイン状態を確認できませんでした。再読み込みしてください。");
      void refreshAccount(data && data.session ? data.session.user : null);
    });
    setMode("login");
  }
  init();
})();
