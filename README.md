# 成人式クイズ

- 参加者: `/` 　主催: `/host.html`（合言葉 = 環境変数 `HOST_PASSWORD`）
- 構成: Cloudflare Workers（静的ファイル）+ Durable Objects（SQLite）1部屋
- 問題: スプレッドシート（CSV公開URL or 貼り付け）から主催画面「問題」タブで読み込み。見本は `public/sample-questions.csv`
- 開発モード: 主催画面「開発モード」タブで参加者スマホの文言・色を変更

## ローカル
```
npm install
echo HOST_PASSWORD=test > .dev.vars
npx wrangler dev
```
## 公開
```
npx wrangler deploy
npx wrangler secret put HOST_PASSWORD
```
