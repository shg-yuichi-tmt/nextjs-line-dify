import { NextRequest, NextResponse } from "next/server";
import { messagingApi, WebhookEvent } from "@line/bot-sdk";
import crypto from "crypto";
import axios from "axios";
import { createClient } from "@supabase/supabase-js";

const lineConfig = {
  channelAccessToken: process.env.LINE_CHANNEL_ACCESS_TOKEN!,
  channelSecret: process.env.LINE_CHANNEL_SECRET!,
};
const client = new messagingApi.MessagingApiClient(lineConfig);

// Supabaseクライアント
const supabase = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_KEY!
);

// LINE署名検証
function validateSignature(body: string, signature: string | null): boolean {
  if (!signature) return false;
  const hash = crypto
    .createHmac("sha256", lineConfig.channelSecret)
    .update(body)
    .digest("base64");
  return signature === hash;
}

export async function POST(req: NextRequest) {
  const body = await req.text(); // JSON.stringifyに変換前の文字列
  const isValid = validateSignature(body, req.headers.get("x-line-signature"));
  if (!isValid) return NextResponse.json({}, { status: 403 });

  const parsed = JSON.parse(body);
  const events: WebhookEvent[] = parsed.events;

  for (const event of events) {
    if (event.type === "message" && event.message.type === "text") {
      const userId = event.source.userId!;
      const userMessage = event.message.text;

      // ユーザーの既存 conversation_id を取得
      const { data: convData, error: convError } = await supabase
        .from("conversation_meta")
        .select("conversation_id")
        .eq("user_id", userId)
        .single();

      if (convError) {
        console.error("Failed to fetch conversation_id:", convError);
        return NextResponse.json(
          { error: "Internal server error" },
          { status: 500 }
        );
      }

      const conversationId: string | undefined = convData?.conversation_id;

      await supabase.from("conversations").insert({
        user_id: userId,
        role: "user",
        message: userMessage,
      });

      const difyResponse = await axios.post(
        `${process.env.DIFY_BASE_URL}/chat-messages`,
        {
          inputs: {},
          query: userMessage,
          user: userId,
          conversation_id: conversationId ?? "",
          response_mode: "blocking",
        },
        {
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${process.env.DIFY_API_KEY}`,
          },
        }
      );

      const assistantMessage = difyResponse.data.answer;
      const newConversationId = difyResponse.data.conversation_id;

      // Supabaseにconversation_idを保存（初回のみINSERT、それ以降はUPDATE）
      if (!conversationId && newConversationId) {
        await supabase.from("conversation_meta").insert({
          user_id: userId,
          conversation_id: newConversationId,
        });
      } else if (conversationId !== newConversationId && newConversationId) {
        await supabase
          .from("conversation_meta")
          .update({ conversation_id: newConversationId })
          .eq("user_id", userId);
      }

      await supabase.from("conversations").insert({
        user_id: userId,
        role: "assistant",
        message: assistantMessage,
      });

      await client.replyMessage({
        replyToken: event.replyToken,
        messages: [
          {
            type: "text",
            text: assistantMessage,
          },
        ],
      });
    }
  }

  return NextResponse.json({ status: "ok" }, { status: 200 });
}
