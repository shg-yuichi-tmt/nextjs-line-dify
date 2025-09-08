# LINE Bot メッセージフロー図解

## 🔄 システム構成・メッセージフロー

```
┌──────────────────────────────────────┐
│         LINE Messaging API           │
│ (Webhook → your-domain.com)          │
└───────────────┬──────────────────────┘
                │ HTTPS POST /api/line-webhook
                │ Header: x-line-signature
                ▼
┌──────────────────────────────────────┐
│      Next.js API Server              │
│   - ポート 3000 (本プロジェクト)     │
│   - /api/line-webhook エンドポイント │
│   - LINE Bot SDK で受信処理          │
│   - 署名検証 (HMAC-SHA256)           │
└───────────────┬──────────────────────┘
                │ HTTPS API呼び出し
                │ Authorization: Bearer {DIFY_API_KEY}
                ▼
┌──────────────────────────────────────┐
│        Dify AI Platform              │
│   - server-choice-demo.site/v1       │
│   - POST /chat-messages              │
│   - チャットボット AI処理            │
└───────────────┬──────────────────────┘
                │
                │ (会話履歴・文脈保存)
                ▼
┌──────────────────────────────────────┐
│          Supabase Database           │
│   - conversation_meta テーブル       │
│   - conversations テーブル           │
│   - 会話ID・メッセージ履歴管理       │
└──────────────────────────────────────┘
```

## 📱 詳細メッセージ処理フロー

```
1. LINE ユーザー → メッセージ送信
   │
   ▼
2. LINE Platform → Webhook POST /api/line-webhook
   │
   │ ・リクエスト署名 (x-line-signature)
   │ ・イベントデータ (JSON)
   │
   ▼
3. Next.js API Server → 署名検証・解析
   │
   │ ❌ 署名無効 → 403 Forbidden
   │ ✅ 署名有効 → 処理続行
   │
   ▼
4. Supabase → 既存会話ID取得
   │
   │ SELECT conversation_id FROM conversation_meta
   │ WHERE user_id = 'LINE_USER_ID';
   │
   ▼
5. Supabase → ユーザーメッセージ保存
   │
   │ INSERT INTO conversations
   │ (user_id, role='user', message);
   │
   ▼
6. Dify API → AI処理リクエスト
   │
   │ POST /chat-messages
   │ {
   │   "query": "ユーザーメッセージ",
   │   "user": "LINE_USER_ID",
   │   "conversation_id": "既存ID",
   │   "response_mode": "blocking"
   │ }
   │
   ▼
7. Supabase → 会話ID更新・保存
   │
   │ 初回: INSERT INTO conversation_meta
   │ 既存: UPDATE conversation_meta SET conversation_id
   │
   ▼
8. Supabase → AIレスポンス保存
   │
   │ INSERT INTO conversations
   │ (user_id, role='assistant', message);
   │
   ▼
9. LINE API → 返信送信
   │
   │ client.replyMessage({
   │   replyToken,
   │   messages: [{ type: "text", text: AI回答 }]
   │ });
   │
   ▼
10. LINE ユーザー → AI回答受信・表示
```
