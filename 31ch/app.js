(() => {
  "use strict";
  const SUPABASE_URL = "https://ewiurxmmomtcjfvjfpus.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_nvWYS-dOfApdIClbRV0A1Q_9UgaPM90";
  const THREAD_PAGE_SIZE = 30, POST_PAGE_SIZE = 100, REFRESH_MS = 20000;
  const REPORT_REASONS = {
    spam: "スパム・迷惑投稿",
    harassment: "嫌がらせ・攻撃的な内容",
    personal_info: "個人情報",
    copyright: "著作権・権利侵害",
    other: "その他"
  };
  const $ = (id) => document.getElementById(id);
  const state = {
    supabase:null,user:null,profile:null,isAdmin:false,threadId:null,thread:null,
    postsLoaded:0,totalPosts:0,lastPostId:null,oldestPostId:null,threadOffset:0,threadTotal:0,postsCache:[],hasOlderPosts:false,
    searchTerm:"",busy:false,timer:null,canManageThread:false,myPostIds:new Set(),enterSends:false
  };

  let realtimeClient = null;
  function connectThreadRealtime(threadId) {
    if (!window.Ch31Realtime || !threadId) return;
    if (!realtimeClient) {
      realtimeClient = new window.Ch31Realtime(state.supabase, message => {
        if (message.threadId !== state.threadId) return;
        if (message.event === "refresh") {
          if (state.threadId) void refreshNewPosts();
        }
      });
    }
    void realtimeClient.connect(threadId);
  }
  function disconnectThreadRealtime() {
    if (realtimeClient) realtimeClient.disconnect();
  }

  function notice(message, kind) {
    const box=$("globalNotice"); box.textContent=message;
    box.className="notice"+(kind?" "+kind:"");
  }
  function dateText(value) {
    const date=new Date(value);
    return Number.isNaN(date.getTime())?"日時不明":new Intl.DateTimeFormat("ja-JP",{
      year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"
    }).format(date);
  }
  function node(tag, className, text) {
    const item=document.createElement(tag);
    if(className)item.className=className;
    if(text!==undefined)item.textContent=String(text);
    return item;
  }
  function isRateLimitError(error) {
    return String(error&&error.message||"").includes("RATE_LIMITED")
      || Boolean(error&&error.context&&error.context.status===429);
  }
  function guestClientKey() {
    try {
      let key=window.localStorage.getItem("mhn31_guest_key");
      if(!key){key=window.crypto&&window.crypto.randomUUID?window.crypto.randomUUID():String(Date.now())+"-"+String(Math.random());window.localStorage.setItem("mhn31_guest_key",key);}
      return key;
    } catch (_) {
      return window.crypto&&window.crypto.randomUUID?window.crypto.randomUUID():String(Date.now())+"-"+String(Math.random());
    }
  }
  function errorText(error) {
    const msg=String(error&&error.message||""), code=String(error&&error.code||"");
    if(msg.includes("RATE_LIMITED"))return "投稿制限に達しました。10分ほど待ってから、もう一度投稿してください。";
    if(msg.includes("ONLY_AUTHOR_CAN_EDIT"))return "自分の投稿だけ編集できます。";
    if(msg.includes("POST_IDENTITY_IS_IMMUTABLE"))return "投稿者情報などは変更できません。";
    if(msg.includes("AUTHENTICATION_REQUIRED")||code==="42501")return "この操作を行う権限がありません。";
    if(msg.includes("INVALID_THREAD_TITLE"))return "タイトルは1〜120文字で入力してください。";
    if(msg.includes("INVALID_POST_BODY"))return "本文は1〜2,000文字で入力してください。";
    if(code==="23514")return "入力内容が投稿ルールに合っていません。文字数などを確認してください。";
    if(code==="PGRST116")return "対象のスレッドが見つかりません。";
    return "処理に失敗しました。ネットワークを確認して、もう一度お試しください。";
  }
  function syncEnterModeControls() {
    const mode=state.enterSends;
    [
      ["threadEnterSends","threadEnterModeText","threadEnterModeHint"],
      ["replyEnterSends","replyEnterModeText","replyEnterModeHint"]
    ].forEach(([checkboxId,textId,hintId])=>{
      const checkbox=$(checkboxId);
      if(checkbox)checkbox.checked=mode;
      const status=$(textId),hint=$(hintId);
      if(status)status.textContent=mode?"送信モード":"改行モード";
      if(hint)hint.textContent=mode
        ?"Enter：送信 ／ Shift+Enter：改行"
        :"Enter：改行 ／ Shift+Enter：送信";
    });
  }
  function setupEnterMode() {
    try{state.enterSends=window.localStorage.getItem("mhn31_enter_sends")==="1";}catch(_){}
    syncEnterModeControls();
    [
      ["threadEnterSends","threadBody"],
      ["replyEnterSends","replyBody"]
    ].forEach(([checkboxId,textareaId])=>{
      $(checkboxId).addEventListener("change",event=>{
        state.enterSends=event.currentTarget.checked;
        try{window.localStorage.setItem("mhn31_enter_sends",state.enterSends?"1":"0");}catch(_){}
        syncEnterModeControls();
      });
      $(textareaId).addEventListener("keydown",event=>{
        if(event.key!=="Enter"||event.altKey||event.ctrlKey||event.metaKey||event.isComposing||event.keyCode===229)return;
        const shouldSubmit=state.enterSends!==event.shiftKey;
        if(!shouldSubmit)return;
        event.preventDefault();
        if(event.currentTarget.form)event.currentTarget.form.requestSubmit();
      });
    });
  }
  function updateAuthUI() {
    const signed=Boolean(state.user);
    $("accountState").textContent=signed?(state.profile&&state.profile.display_name||"ログイン中"):"未ログイン";
    $("authLink").hidden=signed;$("logoutButton").hidden=!signed;
    $("composerLoginNote").textContent=signed
      ?"投稿表示はアカウント設定で変更できます。"
      :"ログインなしで投稿できます。未ログイン投稿は「風吹けば名無し」と表示されます。";
    $("openComposerButton").hidden=false;
    $("replyLoginNote").textContent=signed
      ?"投稿表示はアカウント設定で変更できます。"
      :"ログインなしでも返信できます。未ログイン投稿は「風吹けば名無し」と表示されます。";
    $("replyForm").hidden=false;
    $("profileBox").hidden=!signed;
    $("adminReportsBox").hidden=!state.isAdmin;
    if(document.activeElement!==$("profileNameInput")){
      $("profileNameInput").value=state.profile&&state.profile.display_name||"";
    }
    $("profileStatus").textContent=state.profile&&state.profile.display_name
      ?"現在のニックネーム："+state.profile.display_name
      :"ニックネームは未設定です。表示名の詳細設定はアカウント画面から行えます。";
  }
  async function loadProfile() {
    state.profile=null;state.isAdmin=false;
    if(state.user){
      const result=await state.supabase.from("profiles").select("display_name, role").eq("id",state.user.id).maybeSingle();
      if(!result.error){state.profile=result.data||null;state.isAdmin=Boolean(state.profile&&state.profile.role==="admin");}
    }
    updateAuthUI();
  }
  async function saveProfile(event) {
    event.preventDefault();
    if(!state.user)return;
    const value=$("profileNameInput").value.normalize("NFC").trim();
    if(value.length>40){notice("ニックネームは40文字以内にしてください。","error");return;}
    if(value&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)){
      notice("メールアドレスはニックネームに使用できません。別の名前を入力してください。","error");return;
    }
    $("saveProfileButton").disabled=true;
    const result=await state.supabase.from("profiles").update({display_name:value||null}).eq("id",state.user.id);
    $("saveProfileButton").disabled=false;
    if(result.error){notice("ニックネームを保存できませんでした。アカウント画面から設定してください。","error");return;}
    if(!state.profile)state.profile={role:"user"};
    state.profile.display_name=value||null;
    updateAuthUI();
    notice(value?"ニックネームを保存しました。":"ニックネームを消去しました。","success");
  }
  function threadCard(thread,index) {
    const card=node("article","thread-card");
    card.append(node("span","thread-number",index+1+state.threadOffset));
    const main=node("div","thread-main");
    const open=node("button","thread-open",thread.title);open.type="button";
    open.addEventListener("click",()=>{void openThread(thread.id,true);});
    const meta=node("div","thread-meta");
    meta.append(node("span","","最終更新 "+dateText(thread.updated_at||thread.created_at)));
    meta.append(node("span","","作成 "+dateText(thread.created_at)));
    main.append(open,meta);card.append(main);return card;
  }
  async function loadThreads(reset) {
    if(!state.supabase||state.threadId)return;
    if(reset)state.threadOffset=0;
    $("refreshButton").disabled=true;
    if(reset)$("threadList").replaceChildren(node("div","empty-state","読み込み中…"));
    let query=state.supabase.from("ch31_threads")
      .select("id, title, created_at, updated_at",{count:"exact"})
      .order("updated_at",{ascending:false})
      .range(state.threadOffset,state.threadOffset+THREAD_PAGE_SIZE-1);
    if(state.searchTerm)query=query.ilike("title","%"+state.searchTerm.replace(/[%_]/g,"")+"%");
    const result=await query;$("refreshButton").disabled=false;
    if(result.error){
      $("threadList").replaceChildren(node("div","empty-state",errorText(result.error)));
      notice("スレッドを読み込めませんでした。接続設定を確認してください。","error");return;
    }
    const threads=result.data||[];state.threadTotal=result.count||0;
    if(reset)$("threadList").replaceChildren();
    threads.forEach((thread,index)=>$("threadList").append(threadCard(thread,index)));
    if(state.threadOffset===0&&threads.length===0){
      $("threadList").append(node("div","empty-state",state.searchTerm?"検索に一致するスレッドはありません。":"まだスレッドはありません。最初の話題を作ってみよう！"));
    }
    state.threadOffset+=threads.length;
    $("threadCount").textContent=state.threadTotal+"件のスレッド";
    $("moreThreadsButton").hidden=state.threadOffset>=state.threadTotal||threads.length===0;
    notice("掲示板に接続しています。20秒ごとに新着を確認します。","success");
  }
  async function submitReport(post, details, form) {
    const select=form.querySelector("select");
    const textarea=form.querySelector("textarea");
    const button=form.querySelector("button[type=submit]");
    button.disabled=true;
    const result=await state.supabase.functions.invoke("ch31-guest-post",{
      body:{action:"report",postId:post.id,reason:select.value,detail:textarea.value.trim(),clientKey:guestClientKey()}
    });
    button.disabled=false;
    if(result.error||!result.data||!result.data.reportId){
      const message=String(result.error&&result.error.message||"");
      notice(isRateLimitError(result.error)
        ?"通報が続いています。10分ほど待ってから送信してください。"
        :"通報を送信できませんでした。時間をおいて再度お試しください。","error");
      return;
    }
    form.reset();details.open=false;
    notice("通報を受け付けました。運営が内容を確認します。","success");
  }
  function reportControls(post) {
    const details=node("details","post-report");
    details.append(node("summary","","通報する"));
    const form=node("form","report-form");
    const label=node("label","","通報理由");
    const select=document.createElement("select");select.required=true;
    Object.entries(REPORT_REASONS).forEach(([value,title])=>{
      const option=document.createElement("option");option.value=value;option.textContent=title;select.append(option);
    });
    label.append(select);
    const textLabel=node("label","","補足（任意・500文字まで）");
    const textarea=document.createElement("textarea");textarea.maxLength=500;textarea.rows=2;
    textarea.placeholder="問題の内容を簡単に説明してください";
    textLabel.append(textarea);
    const button=node("button","button button-quiet button-small","通報を送信");button.type="submit";
    form.append(label,textLabel,button);
    form.addEventListener("submit",event=>{event.preventDefault();void submitReport(post,details,form);});
    details.append(form);return details;
  }
  async function deletePost(post, button) {
    if(!window.confirm("この投稿を削除しますか？"))return;
    button.disabled=true;
    const result=await state.supabase.from("ch31_posts").delete().eq("id",post.id);
    if(result.error){notice(errorText(result.error),"error");button.disabled=false;return;}
    state.myPostIds.delete(Number(post.id));
    await reloadPosts();
    notice("投稿を削除しました。","success");
  }
  function beginEditPost(post, article) {
    const bodyElement=article.querySelector(".post-body");
    const form=node("form","post-edit-form");
    const textarea=document.createElement("textarea");
    textarea.maxLength=2000;textarea.rows=5;textarea.required=true;textarea.value=post.body;
    const actions=node("div","post-edit-actions");
    const cancel=node("button","button button-quiet button-small","キャンセル");cancel.type="button";
    const save=node("button","button button-primary button-small","保存");save.type="submit";
    cancel.addEventListener("click",()=>{form.replaceWith(node("div","post-body",post.body));});
    form.addEventListener("submit",async event=>{
      event.preventDefault();
      const value=textarea.value.trim();
      if(!value){notice("本文を入力してください。","error");return;}
      if(value.length>2000){notice("本文は2,000文字以内にしてください。","error");return;}
      save.disabled=true;cancel.disabled=true;
      const result=await state.supabase.from("ch31_posts").update({body:value}).eq("id",post.id);
      if(result.error){
        notice(errorText(result.error),"error");
        save.disabled=false;cancel.disabled=false;
        return;
      }
      notice("投稿を編集しました。","success");
      await reloadPosts();
    });
    actions.append(cancel,save);
    form.append(textarea,actions);
    bodyElement.replaceWith(form);
    textarea.focus();
  }
  function postElement(post) {
    const article=node("article","post"),head=node("div","post-head");
    head.append(node("span","post-number","No."+post.id));
    head.append(node("span","post-name",post.display_name||"風吹けば名無し"));
    head.append(node("span","",dateText(post.created_at)));
    const isMine=state.myPostIds.has(Number(post.id));
    if(isMine){
      const edit=node("button","button button-quiet button-small post-edit","編集");edit.type="button";
      edit.addEventListener("click",()=>beginEditPost(post,article));
      head.append(edit);
    }
    if(state.isAdmin||state.canManageThread||isMine){
      const remove=node("button","button button-quiet button-small post-delete",isMine?"削除": "削除");remove.type="button";
      remove.addEventListener("click",()=>{void deletePost(post,remove);});
      head.append(remove);
    }
    article.append(head,node("div","post-body",post.body),reportControls(post));return article;
  }
  async function loadPostPage(append) {
    if(!state.threadId)return;
    let query=state.supabase.from("ch31_posts")
      .select("id, thread_id, display_name, body, created_at")
      .eq("thread_id",state.threadId);
    if(append&&state.oldestPostId!==null){
      query=query.lt("id",state.oldestPostId).order("id",{ascending:false}).limit(POST_PAGE_SIZE+1);
    }else{
      query=query.order("id",{ascending:false}).limit(POST_PAGE_SIZE+1);
    }
    const result=await query;
    if(result.error){notice("投稿を読み込めませんでした。","error");if(!append)$("postList").replaceChildren(node("div","empty-state",errorText(result.error)));return;}
    const raw=result.data||[];
    state.hasOlderPosts=raw.length>POST_PAGE_SIZE;
    const posts=raw.slice(0,POST_PAGE_SIZE).reverse();
    if(!append){
      $("postList").replaceChildren();state.postsLoaded=0;state.postsCache=[];
      state.lastPostId=posts.length?posts[posts.length-1].id:null;
      state.oldestPostId=posts.length?posts[0].id:null;
    }else if(posts.length){
      state.oldestPostId=posts[0].id;
    }
    if(append){
      state.postsCache=posts.concat(state.postsCache);
      const fragment=document.createDocumentFragment();
      posts.forEach(post=>fragment.append(postElement(post)));
      $("postList").insertBefore(fragment,$("postList").firstChild);
    }else{
      state.postsCache=posts;
      posts.forEach(post=>$("postList").append(postElement(post)));
    }
    state.postsLoaded=state.postsCache.length;
    state.totalPosts=state.postsLoaded;
    $("postCount").textContent=state.hasOlderPosts?state.postsLoaded+"件以上":state.postsLoaded+"件";
    $("olderPostsButton").hidden=!state.hasOlderPosts;
  }
  async function reloadPosts() {
    if(!state.threadId)return;
    const result=await state.supabase.from("ch31_posts")
      .select("id, thread_id, display_name, body, created_at")
      .eq("thread_id",state.threadId).order("id",{ascending:false}).limit(POST_PAGE_SIZE+1);
    if(result.error){notice("投稿を再読み込みできませんでした。","error");return;}
    const raw=result.data||[];
    state.hasOlderPosts=raw.length>POST_PAGE_SIZE;
    const posts=raw.slice(0,POST_PAGE_SIZE).reverse();
    state.postsCache=posts;
    $("postList").replaceChildren(...posts.map(postElement));
    state.postsLoaded=posts.length;state.totalPosts=posts.length;
    state.oldestPostId=posts.length?posts[0].id:null;
    state.lastPostId=posts.length?posts[posts.length-1].id:null;
    $("postCount").textContent=state.hasOlderPosts?posts.length+"件以上":posts.length+"件";
    $("olderPostsButton").hidden=!state.hasOlderPosts;
  }
  async function refreshNewPosts() {
    if(!state.threadId||state.lastPostId===null)return;
    const result=await state.supabase.from("ch31_posts")
      .select("id, thread_id, display_name, body, created_at")
      .eq("thread_id",state.threadId).gt("id",state.lastPostId)
      .order("id",{ascending:true}).limit(100);
    if(result.error||!result.data||!result.data.length)return;
    if(state.user)await refreshThreadPermissions();
    result.data.forEach(post=>{
      state.postsCache.push(post);$("postList").append(postElement(post));state.lastPostId=post.id;
      state.postsLoaded+=1;state.totalPosts+=1;
    });
    $("postCount").textContent=state.hasOlderPosts?state.postsLoaded+"件以上":state.totalPosts+"件";
    if($("postList").lastElementChild)$("postList").lastElementChild.scrollIntoView({block:"nearest"});
  }
  async function loadAdminReports() {
    if(!state.isAdmin)return;
    $("loadReportsButton").disabled=true;
    const result=await state.supabase.rpc("ch31_admin_list_reports");
    $("loadReportsButton").disabled=false;
    const host=$("adminReportList");host.replaceChildren();
    if(result.error){host.append(node("p","muted","通報を読み込めませんでした。"));return;}
    const reports=result.data||[];
    if(!reports.length){host.append(node("p","muted","通報はありません。"));return;}
    reports.forEach(report=>{
      const card=node("article","admin-report");
      const heading=node("div","admin-report-heading");
      heading.append(node("strong","",REPORT_REASONS[report.reason]||report.reason));
      heading.append(node("span","muted",dateText(report.created_at)+" · "+report.status));
      card.append(heading,node("p","admin-report-meta","スレッド: "+(report.thread_title||"削除済み")));
      card.append(node("p","admin-report-body","投稿: "+(report.post_body||"")));
      if(report.detail)card.append(node("p","admin-report-detail","補足: "+report.detail));
      if(report.status==="open"){
        const actions=node("div","admin-report-actions");
        [["reviewed","確認済みにする"],["dismissed","対応不要として閉じる"]].forEach(([status,label])=>{
          const button=node("button","button button-small",label);button.type="button";
          button.addEventListener("click",async()=>{
            button.disabled=true;
            const update=await state.supabase.rpc("ch31_admin_update_report",{p_report_id:report.report_id,p_status:status});
            if(update.error){button.disabled=false;notice("通報状態を更新できませんでした。","error");return;}
            await loadAdminReports();
          });
          actions.append(button);
        });
        card.append(actions);
      }
      host.append(card);
    });
  }
  async function refreshThreadPermissions() {
    state.canManageThread=false;
    state.myPostIds=new Set();
    if(state.user&&state.threadId){
      const [ownedPosts,ownerCheck]=await Promise.all([
        state.supabase.rpc("ch31_my_post_ids",{p_thread_id:state.threadId}),
        state.supabase.rpc("ch31_can_manage_thread",{p_thread_id:state.threadId})
      ]);
      if(!ownedPosts.error){
        state.myPostIds=new Set((ownedPosts.data||[]).map(row=>Number(row.post_id)));
      }
      if(!ownerCheck.error)state.canManageThread=ownerCheck.data===true;
    }
    $("deleteThreadButton").hidden=!(state.isAdmin||state.canManageThread);
  }
  async function openThread(id,pushState) {
    const result=await state.supabase.from("ch31_threads")
      .select("id, title, created_at, updated_at").eq("id",id).maybeSingle();
    if(result.error||!result.data){notice("指定されたスレッドが見つかりません。","error");return;}
    state.threadId=id;state.thread=result.data;
    connectThreadRealtime(id);state.postsLoaded=0;state.totalPosts=0;state.lastPostId=null;state.oldestPostId=null;state.postsCache=[];state.hasOlderPosts=false;
    state.canManageThread=false;state.myPostIds=new Set();
    $("listView").hidden=true;$("detailView").hidden=false;
    $("detailTitle").textContent=state.thread.title;
    $("detailMeta").textContent="作成 "+dateText(state.thread.created_at)+" · 最終更新 "+dateText(state.thread.updated_at);
    $("postList").replaceChildren(node("div","empty-state","会話を読み込み中…"));
    $("replyBody").value="";$("replyCharCount").textContent="0 / 2,000";
    // 会話履歴の取得を最優先。権限確認RPCは並行実行し、表示をブロックさせない。
    const permissionTask=refreshThreadPermissions().then(()=>{
      if(state.threadId===id)$("postList").replaceChildren(...state.postsCache.map(postElement));
    });
    await loadPostPage(false);
    void permissionTask;
    window.scrollTo({top:0,behavior:"smooth"});
    if(pushState){const url=new URL(window.location.href);url.searchParams.set("thread",id);window.history.pushState({thread:id},"",url);}
  }
  function closeThread(pushState) {
    disconnectThreadRealtime();
    state.threadId=null;state.thread=null;$("detailView").hidden=true;$("listView").hidden=false;
    if(pushState){const url=new URL(window.location.href);url.searchParams.delete("thread");window.history.pushState({},"",url);}
    void loadThreads(true);window.scrollTo({top:0,behavior:"smooth"});
  }
  async function deleteThread() {
    if((!state.isAdmin&&!state.canManageThread)||!state.threadId)return;
    if(!window.confirm("このスレッドとすべての返信を削除しますか？この操作は取り消せません。"))return;
    const result=await state.supabase.from("ch31_threads").delete().eq("id",state.threadId);
    if(result.error){notice(errorText(result.error),"error");return;}
    closeThread(true);notice("スレッドを削除しました。","success");
  }
  async function createThread(event) {
    event.preventDefault();if(state.busy)return;
    const title=$("threadTitle").value.trim(),body=$("threadBody").value.trim();
    if(!title||!body){notice("タイトルと最初の投稿を入力してください。","error");return;}
    state.busy=true;$("createThreadButton").disabled=true;$("createThreadButton").textContent="作成中…";
    let threadId=null, error=null;
    if(state.user){
      const result=await state.supabase.rpc("ch31_create_thread",{p_title:title,p_body:body,p_show_nickname:false});
      threadId=result.data;error=result.error;
    }else{
      const result=await state.supabase.functions.invoke("ch31-guest-post",{body:{action:"create_thread",title,body,clientKey:guestClientKey()}});
      threadId=result.data&&result.data.threadId;error=result.error;
    }
    state.busy=false;$("createThreadButton").disabled=false;$("createThreadButton").textContent="作成して投稿";
    if(error||!threadId){
      const message=String(error&&error.message||"");
      notice(isRateLimitError(error)
        ?"10分あたりのスレッド作成上限（6件）に達しました。"
        :errorText(error),"error");return;
    }
    $("threadForm").reset();syncEnterModeControls();$("threadForm").hidden=true;$("openComposerButton").hidden=false;
    notice("スレッドを作成しました。","success");await openThread(threadId,true);
  }
  async function createReply(event) {
    event.preventDefault();if(!state.threadId||state.busy)return;
    const body=$("replyBody").value.trim();if(!body){notice("返信内容を入力してください。","error");return;}
    state.busy=true;$("replyButton").disabled=true;
    let error=null;
    if(state.user){
      const result=await state.supabase.from("ch31_posts").insert({
        thread_id:state.threadId,show_nickname:false,body
      }).select("id").single();
      error=result.error;
      if(!error&&result.data)state.myPostIds.add(Number(result.data.id));
    }else{
      const result=await state.supabase.functions.invoke("ch31-guest-post",{
        body:{action:"create_reply",threadId:state.threadId,body,clientKey:guestClientKey()}
      });
      error=result.error;
    }
    state.busy=false;$("replyButton").disabled=false;
    if(error){
      const message=String(error.message||"");
      notice(isRateLimitError(error)
        ?"10分あたりの返信上限（300件）に達しました。"
        :errorText(error),"error");return;
    }
    $("replyBody").value="";$("replyCharCount").textContent="0 / 2,000";
    await refreshNewPosts();notice("返信を投稿しました。","success");
  }
  function bindEvents() {
    setupEnterMode();
    $("searchForm").addEventListener("submit",event=>{
      event.preventDefault();state.searchTerm=$("searchInput").value.trim().slice(0,80);void loadThreads(true);
    });
    $("clearSearchButton").addEventListener("click",()=>{
      $("searchInput").value="";state.searchTerm="";void loadThreads(true);
    });
    $("refreshButton").addEventListener("click",()=>{
      if(state.threadId)void reloadPosts();else void loadThreads(true);
    });
    $("moreThreadsButton").addEventListener("click",()=>{void loadThreads(false);});
    $("openComposerButton").addEventListener("click",()=>{
      $("threadForm").hidden=false;$("openComposerButton").hidden=true;$("threadTitle").focus();
    });
    $("cancelComposerButton").addEventListener("click",()=>{
      $("threadForm").reset();syncEnterModeControls();$("threadForm").hidden=true;$("openComposerButton").hidden=false;
    });
    $("threadForm").addEventListener("submit",createThread);
    $("profileForm").addEventListener("submit",saveProfile);
    $("replyForm").addEventListener("submit",createReply);
    $("replyBody").addEventListener("input",()=>{
      $("replyCharCount").textContent=$("replyBody").value.length.toLocaleString("ja-JP")+" / 2,000";
    });
    $("olderPostsButton").addEventListener("click",()=>{void loadPostPage(true);});
    $("backButton").addEventListener("click",()=>closeThread(true));
    $("copyLinkButton").addEventListener("click",async()=>{
      try{await navigator.clipboard.writeText(window.location.href);notice("スレッドのリンクをコピーしました。","success");}
      catch(_){notice("コピーできませんでした。アドレス欄からコピーしてください。","error");}
    });
    $("deleteThreadButton").addEventListener("click",deleteThread);
    $("loadReportsButton").addEventListener("click",()=>{void loadAdminReports();});
    $("logoutButton").addEventListener("click",async()=>{
      $("logoutButton").disabled=true;const result=await state.supabase.auth.signOut();$("logoutButton").disabled=false;
      if(result.error)notice("ログアウトに失敗しました。","error");else notice("ログアウトしました。","success");
    });
    window.addEventListener("popstate",()=>{
      const id=new URLSearchParams(window.location.search).get("thread");
      if(id)void openThread(id,false);else if(state.threadId)closeThread(false);
    });
  }
  async function init() {
    if(!window.supabase||typeof window.supabase.createClient!=="function"){
      notice("Supabaseクライアントを読み込めませんでした。ページを再読み込みしてください。","error");return;
    }
    state.supabase=window.supabase.createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY,{
      auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}
    });
    window.__mhnSupabaseClient=state.supabase;bindEvents();
    const session=await state.supabase.auth.getSession();
    state.user=session.data&&session.data.session?session.data.session.user:null;
    await loadProfile();
    state.supabase.auth.onAuthStateChange((_event,newSession)=>{
      window.setTimeout(async()=>{
        state.user=newSession?newSession.user:null;await loadProfile();
        if(state.isAdmin)void loadAdminReports();
        if(state.threadId){await refreshThreadPermissions();await reloadPosts();}else await loadThreads(true);
      },0);
    });
    const requested=new URLSearchParams(window.location.search).get("thread");
    if(requested)await openThread(requested,false);else await loadThreads(true);
    if(state.isAdmin)void loadAdminReports();
    state.timer=window.setInterval(()=>{
      if(document.hidden||!state.supabase)return;
      // Realtime is primary for an open thread; polling remains the fallback if channel auth/connection fails.
      if(state.threadId && realtimeClient && realtimeClient.isSubscribed()) return;
      if(state.threadId)void refreshNewPosts();else void loadThreads(true);
    },REFRESH_MS);
  }
  void init();
})();
