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
  const startEmailChangeButton = document.getElementById("startEmailChangeButton");
  const emailReauthForm = document.getElementById("emailReauthForm");
  const emailReauthPassword = document.getElementById("emailReauthPassword");
  const emailReauthButton = document.getElementById("emailReauthButton");
  const cancelEmailChangeButton = document.getElementById("cancelEmailChangeButton");
  const emailChangeForm = document.getElementById("emailChangeForm");
  const newEmail = document.getElementById("newEmail");
  const emailChangeSubmitButton = document.getElementById("emailChangeSubmitButton");
  const cancelEmailChangeFormButton = document.getElementById("cancelEmailChangeFormButton");
  const emailChangeStatus = document.getElementById("emailChangeStatus");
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

  function resetEmailChangeFlow() {
    emailReauthForm.hidden = true; emailChangeForm.hidden = true;
    emailReauthPassword.value = ""; newEmail.value = ""; emailChangeStatus.textContent = "";
    startEmailChangeButton.hidden = false;
  }
  async function confirmEmailChangeIdentity(event) {
    event.preventDefault();
    if (!activeUser || emailReauthButton.disabled) return;
    emailReauthButton.disabled = true; emailChangeStatus.textContent = "本人確認しています…";
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email: activeUser.email, password: emailReauthPassword.value });
      if (error) throw error;
      if (!data.user || data.user.id !== activeUser.id || !data.session) throw new Error("Identity verification failed");
      activeUser = data.user; emailReauthPassword.value = "";
      emailReauthForm.hidden = true; emailChangeForm.hidden = false;
      emailChangeStatus.textContent = "本人確認が完了しました。新しいメールアドレスを入力してください。";
      newEmail.focus();
    } catch (error) {
      emailChangeStatus.textContent = /Invalid login credentials/i.test(String(error && error.message))
        ? "パスワードが違います。もう一度確認してください。"
        : "本人確認に失敗しました。入力内容とネットワークを確認してください.";
    } finally { emailReauthButton.disabled = false; }
  }
  async function submitEmailChange(event) {
    event.preventDefault();
    if (!activeUser || emailChangeSubmitButton.disabled) return;
    const email = newEmail.value.trim();
    if (!email || email.length > 254 || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)) {
      emailChangeStatus.textContent = "有効なメールアドレスを入力してください。"; newEmail.focus(); return;
    }
    if (email.toLowerCase() === String(activeUser.email || "").toLowerCase()) {
      emailChangeStatus.textContent = "現在と同じメールアドレスです。別のアドレスを入力してください。"; return;
    }
    emailChangeSubmitButton.disabled = true; emailChangeStatus.textContent = "確認メールを送信しています…";
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const token = sessionData && sessionData.session && sessionData.session.access_token;
      if (!token) throw new Error("No active session");
      const response = await fetch(SUPABASE_URL + "/functions/v1/mhn-email-change", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "apikey": SUPABASE_PUBLISHABLE_KEY, "Authorization": "Bearer " + token },
        body: JSON.stringify({ email }), credentials: "omit", cache: "no-store"
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(response.status === 409 ? "Email unavailable" : response.status === 400 ? "Invalid email" : response.status === 401 ? "Session expired" : "Request failed");
      emailChangeStatus.textContent = result.message || "新しいメールアドレスに確認メールを送信しました。メール内のリンクを開いて変更を完了してください。";
      emailChangeForm.hidden = true; startEmailChangeButton.hidden = false; newEmail.value = "";
    } catch (error) {
      const message = String(error && error.message || "");
      emailChangeStatus.textContent = message === "Email unavailable" ? "このメールアドレスは既に使用されています。別のアドレスを入力してください。"
        : message === "Invalid email" ? "メールアドレスの形式を確認してください。"
        : message === "Session expired" ? "ログインの有効期限が切れました。再ログインしてからお試しください。"
        : "メールアドレス変更の申請に失敗しました。時間をおいて再度お試しください。";
    } finally { emailChangeSubmitButton.disabled = false; }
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

    startEmailChangeButton.addEventListener("click", () => {
      startEmailChangeButton.hidden = true; emailReauthForm.hidden = false; emailChangeForm.hidden = true;
      emailChangeStatus.textContent = ""; emailReauthPassword.focus();
    });
    emailReauthForm.addEventListener("submit", confirmEmailChangeIdentity);
    emailChangeForm.addEventListener("submit", submitEmailChange);
    cancelEmailChangeButton.addEventListener("click", resetEmailChangeFlow);
    cancelEmailChangeFormButton.addEventListener("click", resetEmailChangeFlow);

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
