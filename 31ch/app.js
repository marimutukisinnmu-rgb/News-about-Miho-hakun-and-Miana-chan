(() => {
  "use strict";
  const SUPABASE_URL = "https://ewiurxmmomtcjfvjfpus.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_nvWYS-dOfApdIClbRV0A1Q_9UgaPM90";
  const THREAD_PAGE_SIZE = 30, POST_PAGE_SIZE = 100, REFRESH_MS = 20000;
  const API_BASE = "https://mhn-31ch.marimu-tukisinnmu.workers.dev";
  async function boardRequest(path, options={}) {
    const headers={"content-type":"application/json"};
    if(state.supabase){const session=await state.supabase.auth.getSession();const token=session.data&&session.data.session&&session.data.session.access_token;if(token)headers.authorization="Bearer "+token;}
    const response=await fetch(API_BASE+path,{method:options.method||"GET",headers,body:options.body===undefined?undefined:JSON.stringify(options.body),cache:"no-store"});
    let data={};try{data=await response.json();}catch(_){}
    if(!response.ok){const error=new Error(data.error||"request_failed");error.code=data.error||"";error.context={status:response.status};throw error;}
    return data;
  }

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
  async function loadThreads(reset) {if(!state.supabase||state.threadId)return;if(reset)state.threadOffset=0;$("refreshButton").disabled=true;if(reset)$("threadList").replaceChildren(node("div","empty-state","読み込み中…"));try{const q=new URLSearchParams({offset:String(state.threadOffset),limit:String(THREAD_PAGE_SIZE),search:state.searchTerm});const r=await boardRequest("/api/threads?"+q);$("refreshButton").disabled=false;const threads=r.threads||[];state.threadTotal=r.total||0;if(reset)$("threadList").replaceChildren();threads.forEach((t,i)=>$("threadList").append(threadCard(t,i)));if(state.threadOffset===0&&!threads.length)$("threadList").append(node("div","empty-state",state.searchTerm?"検索に一致するスレッドはありません。":"まだスレッドはありません。最初の話題を作ってみよう！"));state.threadOffset+=threads.length;$("threadCount").textContent=state.threadTotal+"件のスレッド";$("moreThreadsButton").hidden=state.threadOffset>=state.threadTotal||!threads.length;notice("掲示板に接続しています。","success");}catch(e){$("refreshButton").disabled=false;$("threadList").replaceChildren(node("div","empty-state",errorText(e)));notice("スレッドを読み込めませんでした。","error");}}
  async function submitReport(post,details,form){const select=form.querySelector("select"),textarea=form.querySelector("textarea"),button=form.querySelector("button[type=submit]");button.disabled=true;try{await boardRequest("/api/reports",{method:"POST",body:{postId:post.id,reason:select.value,detail:textarea.value.trim(),clientKey:guestClientKey()}});form.reset();details.open=false;notice("通報を受け付けました。運営が内容を確認します。","success");}catch(e){notice(isRateLimitError(e)?"通報が続いています。10分ほど待ってから送信してください。":"通報を送信できませんでした。時間をおいて再度お試しください。","error");}finally{button.disabled=false;}}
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
  async function deletePost(post,button){if(!window.confirm("この投稿を削除しますか？"))return;button.disabled=true;try{await boardRequest("/api/posts/"+post.id,{method:"DELETE"});state.myPostIds.delete(Number(post.id));await reloadPosts();notice("投稿を削除しました。","success");}catch(e){notice(errorText(e),"error");button.disabled=false;}}
  function beginEditPost(post,article){const bodyElement=article.querySelector(".post-body"),form=node("form","post-edit-form"),textarea=document.createElement("textarea");textarea.maxLength=2000;textarea.rows=5;textarea.required=true;textarea.value=post.body;const actions=node("div","post-edit-actions"),cancel=node("button","button button-quiet button-small","キャンセル"),save=node("button","button button-primary button-small","保存");cancel.type="button";save.type="submit";cancel.addEventListener("click",()=>form.replaceWith(node("div","post-body",post.body)));form.addEventListener("submit",async event=>{event.preventDefault();const value=textarea.value.trim();if(!value||value.length>2000){notice("本文は1〜2,000文字で入力してください。","error");return;}save.disabled=true;cancel.disabled=true;try{await boardRequest("/api/posts/"+post.id,{method:"PATCH",body:{body:value}});notice("投稿を編集しました。","success");await reloadPosts();}catch(e){notice(errorText(e),"error");save.disabled=false;cancel.disabled=false;}});actions.append(cancel,save);form.append(textarea,actions);bodyElement.replaceWith(form);textarea.focus();}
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
  async function loadPostPage(append){if(!state.threadId)return;try{const p=new URLSearchParams({limit:String(POST_PAGE_SIZE+1)});if(append&&state.oldestPostId!==null)p.set("before",String(state.oldestPostId));const r=await boardRequest("/api/threads/"+state.threadId+"/posts?"+p),raw=r.posts||[];state.hasOlderPosts=raw.length>POST_PAGE_SIZE;const posts=raw.slice(0,POST_PAGE_SIZE).reverse();if(!append){$("postList").replaceChildren();state.postsLoaded=0;state.postsCache=[];state.lastPostId=posts.length?posts.at(-1).id:null;state.oldestPostId=posts.length?posts[0].id:null;}else if(posts.length)state.oldestPostId=posts[0].id;if(append){state.postsCache=posts.concat(state.postsCache);const frag=document.createDocumentFragment();posts.forEach(p=>frag.append(postElement(p)));$("postList").insertBefore(frag,$("postList").firstChild);}else{state.postsCache=posts;posts.forEach(p=>$("postList").append(postElement(p)));}state.postsLoaded=state.postsCache.length;state.totalPosts=state.postsLoaded;$("postCount").textContent=state.hasOlderPosts?state.postsLoaded+"件以上":state.postsLoaded+"件";$("olderPostsButton").hidden=!state.hasOlderPosts;}catch(e){notice("投稿を読み込めませんでした。","error");if(!append)$("postList").replaceChildren(node("div","empty-state",errorText(e)));}}
  async function reloadPosts(){if(!state.threadId)return;try{const r=await boardRequest("/api/threads/"+state.threadId+"/posts?limit="+(POST_PAGE_SIZE+1)),raw=r.posts||[],posts=raw.slice(0,POST_PAGE_SIZE).reverse();state.hasOlderPosts=raw.length>POST_PAGE_SIZE;state.postsCache=posts;$("postList").replaceChildren(...posts.map(postElement));state.postsLoaded=posts.length;state.totalPosts=posts.length;state.oldestPostId=posts.length?posts[0].id:null;state.lastPostId=posts.length?posts.at(-1).id:null;$("postCount").textContent=state.hasOlderPosts?posts.length+"件以上":posts.length+"件";$("olderPostsButton").hidden=!state.hasOlderPosts;}catch(_){notice("投稿を再読み込みできませんでした。","error");}}
  async function refreshNewPosts(){if(!state.threadId||state.lastPostId===null)return;try{const r=await boardRequest("/api/threads/"+state.threadId+"/posts?after="+state.lastPostId+"&limit=100"),posts=(r.posts||[]).reverse();if(!posts.length)return;if(state.user)await refreshThreadPermissions();posts.forEach(p=>{state.postsCache.push(p);$("postList").append(postElement(p));state.lastPostId=p.id;state.postsLoaded++;state.totalPosts++;});$("postCount").textContent=state.hasOlderPosts?state.postsLoaded+"件以上":state.totalPosts+"件";if($("postList").lastElementChild)$("postList").lastElementChild.scrollIntoView({block:"nearest"});}catch(_){}}
  async function loadAdminReports(){if(!state.isAdmin)return;$("loadReportsButton").disabled=true;const host=$("adminReportList");try{const r=await boardRequest("/api/reports");$("loadReportsButton").disabled=false;host.replaceChildren();const reports=r.reports||[];if(!reports.length){host.append(node("p","muted","通報はありません。"));return;}reports.forEach(report=>{const card=node("article","admin-report"),heading=node("div","admin-report-heading");heading.append(node("strong","",REPORT_REASONS[report.reason]||report.reason),node("span","muted",dateText(report.created_at)+" · "+report.status));card.append(heading,node("p","admin-report-meta","スレッド: "+(report.thread_title||"削除済み")),node("p","admin-report-body","投稿: "+(report.post_body||"")));if(report.detail)card.append(node("p","admin-report-detail","補足: "+report.detail));if(report.status==="open"){const actions=node("div","admin-report-actions");[["reviewed","確認済みにする"],["dismissed","対応不要として閉じる"]].forEach(([status,label])=>{const b=node("button","button button-small",label);b.type="button";b.addEventListener("click",async()=>{b.disabled=true;try{await boardRequest("/api/reports/"+report.report_id,{method:"PATCH",body:{status}});await loadAdminReports();}catch(_){b.disabled=false;notice("通報状態を更新できませんでした。","error");}});actions.append(b);});card.append(actions);}host.append(card);});}catch(_){$("loadReportsButton").disabled=false;host.replaceChildren(node("p","muted","通報を読み込めませんでした。"));}}
  async function refreshThreadPermissions(){state.canManageThread=false;state.myPostIds=new Set();if(state.user&&state.threadId){try{const x=await boardRequest("/api/permissions/"+state.threadId);state.myPostIds=new Set((x.myPostIds||[]).map(Number));state.canManageThread=!!x.canManageThread;}catch(_){}}$("deleteThreadButton").hidden=!(state.isAdmin||state.canManageThread);}
  async function openThread(id,pushState){try{const thread=await boardRequest("/api/threads/"+id);state.threadId=id;state.thread=thread;connectThreadRealtime(id);state.postsLoaded=0;state.totalPosts=0;state.lastPostId=null;state.oldestPostId=null;state.postsCache=[];state.hasOlderPosts=false;state.canManageThread=false;state.myPostIds=new Set();$("listView").hidden=true;$("detailView").hidden=false;$("detailTitle").textContent=thread.title;$("detailMeta").textContent="作成 "+dateText(thread.created_at)+" · 最終更新 "+dateText(thread.updated_at);$("postList").replaceChildren(node("div","empty-state","会話を読み込み中…"));$("replyBody").value="";$("replyCharCount").textContent="0 / 2,000";const task=refreshThreadPermissions().then(()=>{if(state.threadId===id)$("postList").replaceChildren(...state.postsCache.map(postElement));});await loadPostPage(false);void task;window.scrollTo({top:0,behavior:"smooth"});if(pushState){const url=new URL(window.location.href);url.searchParams.set("thread",id);window.history.pushState({thread:id},"",url);}}catch(_){notice("指定されたスレッドが見つかりません。","error");}}
  function closeThread(pushState) {
    disconnectThreadRealtime();
    state.threadId=null;state.thread=null;$("detailView").hidden=true;$("listView").hidden=false;
    if(pushState){const url=new URL(window.location.href);url.searchParams.delete("thread");window.history.pushState({},"",url);}
    void loadThreads(true);window.scrollTo({top:0,behavior:"smooth"});
  }
  async function deleteThread(){if((!state.isAdmin&&!state.canManageThread)||!state.threadId)return;if(!window.confirm("このスレッドとすべての返信を削除しますか？この操作は取り消せません。"))return;try{await boardRequest("/api/threads/"+state.threadId,{method:"DELETE"});closeThread(true);notice("スレッドを削除しました。","success");}catch(e){notice(errorText(e),"error");}}
  async function createThread(event){event.preventDefault();if(state.busy)return;const title=$("threadTitle").value.trim(),body=$("threadBody").value.trim();if(!title||!body){notice("タイトルと最初の投稿を入力してください。","error");return;}state.busy=true;$("createThreadButton").disabled=true;$("createThreadButton").textContent="作成中…";let id;try{id=(await boardRequest("/api/threads",{method:"POST",body:{title,body,clientKey:guestClientKey()}})).id;}catch(e){notice(isRateLimitError(e)?"10分あたりのスレッド作成上限（6件）に達しました。":errorText(e),"error");}finally{state.busy=false;$("createThreadButton").disabled=false;$("createThreadButton").textContent="作成して投稿";}if(!id)return;$("threadForm").reset();syncEnterModeControls();$("threadForm").hidden=true;$("openComposerButton").hidden=false;notice("スレッドを作成しました。","success");await openThread(id,true);}
  async function createReply(event){event.preventDefault();if(!state.threadId||state.busy)return;const body=$("replyBody").value.trim();if(!body){notice("返信内容を入力してください。","error");return;}state.busy=true;$("replyButton").disabled=true;try{await boardRequest("/api/threads/"+state.threadId+"/posts",{method:"POST",body:{body,clientKey:guestClientKey()}});$("replyBody").value="";$("replyCharCount").textContent="0 / 2,000";await refreshNewPosts();notice("返信を投稿しました。","success");}catch(e){notice(isRateLimitError(e)?"10分あたりの返信上限（300件）に達しました。":errorText(e),"error");}finally{state.busy=false;$("replyButton").disabled=false;}}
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
