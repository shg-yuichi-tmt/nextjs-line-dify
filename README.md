# LINE Bot & Dify 連携チャットボット

オンラインレッスン受講生向けのお問い合わせ対応を行うチャットボットです。LINE Messaging API と Dify を連携させ、Next.js App Router で構築した API サーバーが中継役を果たします。

## アーキテクチャ

```
LINE Messaging API → Next.js API Routes → Dify AI → Supabase Database
                                      ↑
                                  中継サーバー
```

## 技術スタック

- **フレームワーク**: Next.js 15.2.1 (App Router)
- **言語**: TypeScript
- **スタイリング**: Tailwind CSS 4.0
- **データベース**: Supabase
- **AI プラットフォーム**: Dify
- **LINE SDK**: @line/bot-sdk v10.2.0

## 主要機能

- LINE Webhook による自動応答
- Dify AI との連携による知的な対話
- 会話履歴の永続化（Supabase）
- セキュリティ機能（署名検証）

## セットアップ

### 環境変数

`.env.local` ファイルを作成し、以下の環境変数を設定してください：

```env
# LINE Bot設定
LINE_CHANNEL_SECRET=xxxxx
LINE_CHANNEL_ACCESS_TOKEN=xxxxx

# Dify AI設定
DIFY_API_KEY=app-xxxxx
DIFY_BASE_URL=https://your-dify-instance.com/v1

# Supabase設定
NEXT_PUBLIC_SUPABASE_URL=https://xxx.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_secret_xxxxx
```

### データベース初期化

`schema.sql` を使用してSupabaseにテーブルを作成してください。

### 開発サーバー起動

```bash
npm install
npm run dev --turbopack
```

LINE Bot の Webhook URL を `https://yourdomain.com/api/line-webhook` に設定してください。

## API エンドポイント

- `POST /api/line-webhook` - LINE Messaging API からの Webhook を受信

## データベース構造

### conversation_meta テーブル
- `user_id` (string) - LINEユーザーID
- `conversation_id` (string) - Dify会話ID

### conversations テーブル
- `user_id` (string) - LINEユーザーID
- `role` (string) - "user" または "assistant"
- `message` (text) - メッセージ内容
- `created_at` (timestamp) - 作成日時

## デプロイ

```bash
npm run build
npm start
```

## ライセンス

MIT