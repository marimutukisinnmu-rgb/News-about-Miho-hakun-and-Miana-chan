# 31ch

MHN Supabaseを利用するシンプルな掲示板フロントエンドです。

## 配置
GitHub Pagesから `31ch/index.html` を開いて利用します。

## 初期設定
画面右上の「接続設定」にSupabase Project URLと公開用anon/publishable keyを入力します。ブラウザー内に保存されます。

- Secret / service_roleキーを使用しないでください。
- Supabase側のRLS設定が必要です。
- 現状のch31テーブルを使用します。

## 注意
現時点では初期実装です。投稿者表示名のDB側検証、管理者機能、投稿削除、レート制限、公開SELECT時のauthor_id完全非公開化などの強化が必要です。公開掲示板として運用する前にRLSと公開データアクセスを再点検してください。
