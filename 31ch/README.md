# 31ch

MHNの公開掲示板です。ログインせずに閲覧・スレッド作成・返信ができます。MHNアカウントでログインすると、表示名設定や自分の投稿の管理ができます。

## 公開ページ

GitHub Pages の `31ch/index.html` からアクセスします。

## 主な機能

- スレッド一覧（更新日時順）、タイトル検索、ページ追加読み込み
- ログイン不要のスレッド作成・返信
- スレッド単位の共有URL、20秒間隔の新着確認
- 投稿ごとの通報（ログイン不要）
- 管理者向け通報一覧・対応状況の更新
- 自分の投稿本文の編集・削除（ログイン利用者）
- スレ主による自分のスレッド内の投稿削除とスレッド全体の削除
- 管理者による投稿・スレッド削除
- モバイル表示対応

## 投稿表示の設定

`auth.html` の「31chの投稿表示設定」から、スレ主時と通常時の表示を別々に設定できます。

- **自分がスレ主のとき**：「風吹けば名無し」「ニックネーム」「風吹けば名無し★」
- **自分がスレ主ではないとき**：「風吹けば名無し」「ニックネーム」

たとえば「スレ主なら風吹けば名無し★、それ以外ならニックネーム」の組み合わせも可能です。ニックネームは40文字以内で、メールアドレスは使用できません。未ログイン投稿は「風吹けば名無し」です。設定変更は新しい投稿から適用され、過去の投稿名は遡って変更しません。

## 投稿・編集・削除の権限

- ログイン利用者は、自分の投稿本文を編集・削除できます。
- 編集できるのは本文だけです。投稿者ID・表示名・投稿日時・投稿先スレッドは変更できません。
- スレ主は、自分のスレッド内の投稿を削除でき、スレッド全体も削除できます。権限判定には非公開の作成者IDを直接公開せず、保護されたDB関数を使用します。
- スレ主が他人の投稿本文を編集することはできません。
- 管理者は従来どおり、投稿・スレッドを削除できます。
- 未ログイン投稿は投稿者アカウントに結び付かないため、投稿者本人による編集・削除はできません。必要な場合は通報してください。

## 投稿制限

- スレッド作成：10分あたり6件
- 返信：10分あたり300件
- 通報：10分あたり10件
- タイトル：1〜120文字
- 投稿本文：1〜2,000文字
- 通報補足：500文字まで

ログイン投稿はアカウント単位で制限します。未ログイン投稿と通報は Edge Function で接続元IPを一方向ハッシュ化した値を使って制限します。生のIPアドレスは掲示板DBに保存しません。

## 通報・管理

利用者は投稿ごとに理由を選んで通報できます。通報内容は一般公開されず、管理者だけが確認できます。理由はスパム、嫌がらせ、個人情報、著作権・権利侵害、その他です。管理者は「確認済み」または「対応不要」に更新できます。

## Supabase セキュリティ

- 公開用 publishable key 以外の秘密鍵はブラウザーに置きません。
- RLSと列単位の権限で、投稿者ID・スレッド作成者IDを一般利用者に公開しません。
- 未ログイン投稿はEdge Function経由のみ受け付け、サービスロールキーをブラウザーへ出しません。
- ゲスト投稿RPCはサービスロールからのみ実行可能です。
- 投稿者ID・スレッド作成者IDはDBトリガーで設定し、ゲスト投稿ではNULLにします。
- 投稿本文は `textContent` を使って表示し、HTMLとして実行しません。
- 31chのテーブルはPostgres Changesの公開publicationに登録せず、20秒間隔のポーリングを使います。
- 投稿の編集・削除とスレ主の操作権限は、画面表示だけでなくRLSポリシーとDBトリガーでも制御します。

## データベース・Edge Function

- `public.ch31_threads` / `public.ch31_posts`：公開スレッド・投稿
- `private.ch31_reports`：一般利用者からの通報（非公開）
- `private.ch31_rate_limits`：ログイン利用者の制限
- `private.ch31_guest_rate_limits`：ゲスト操作の制限
- `supabase/functions/ch31-guest-post/index.ts`：ゲスト投稿・通報の受付

Supabaseプロジェクト `MHN` を使用します。掲示板の投稿内容は公開されるため、メールアドレス・住所・電話番号などの個人情報を書かないでください。


## Cloudflare Worker / WebSocket

The `worker/` directory contains an isolated Cloudflare Worker package named `mhn-31ch`.
It serves the repository root as static assets and adds a read-only WebSocket event
channel at `/ws/<thread UUID>`. Events contain only a thread UUID and a fixed event
type; clients then use the existing Supabase RLS-protected reads to refresh posts.

The deployed `mhn` Worker is intentionally not replaced by this change. Deploy
`worker/wrangler.jsonc` as a separate Worker first, then configure the 31ch page
to use its public hostname if the deployment uses a separate origin. The current
client helper uses the same origin by default; use the same-origin custom domain
or set the helper's `basePath` / host configuration for a separate Worker.

Supabase remains the authority for sign-in, RLS, guest posting, reports, moderation,
edits and deletes. The notification ingress is server-to-server and must use a
Worker secret; never put that secret in browser code.


## Supabase Realtime notifications

Live updates use Supabase Realtime private Broadcast channels named
`ch31:thread:<thread UUID>`. Broadcast payloads contain only `thread_id`
and the fixed `refresh` event; post bodies, author IDs, emails, and report
details are never broadcast. Clients fetch actual post data through existing
Supabase RLS-protected queries.

The SQL migration for this optional notification layer is
`supabase/migrations/20261217100000_ch31_private_broadcast_notifications.sql`.
Apply it to the MHN Supabase project before enabling the Broadcast client.
