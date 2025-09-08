import { NextRequest, NextResponse } from "next/server";
import { messagingApi, WebhookEvent } from "@line/bot-sdk";
import crypto from "crypto";
import axios, { AxiosError } from "axios";
import { createClient } from "@supabase/supabase-js";

interface ErrorContext {
  operation: string;
  userId?: string;
  details?: unknown;
}

class APIError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public context: ErrorContext
  ) {
    super(message);
    this.name = "APIError";
  }
}

function logError(error: unknown, context: ErrorContext): void {
  const timestamp = new Date().toISOString();
  const logData = {
    timestamp,
    operation: context.operation,
    userId: context.userId,
    error:
      error instanceof Error
        ? {
            name: error.name,
            message: error.message,
            stack: error.stack,
          }
        : error,
    details: context.details,
  };

  console.error(
    `[ERROR] ${context.operation}:`,
    JSON.stringify(logData, null, 2)
  );
}

function handleError(error: unknown, context: ErrorContext): NextResponse {
  logError(error, context);

  if (error instanceof APIError) {
    return NextResponse.json(
      { error: error.message },
      { status: error.statusCode }
    );
  }

  if (error instanceof AxiosError) {
    const statusCode = error.response?.status || 500;
    const message = error.response?.data?.message || "External API error";
    return NextResponse.json({ error: message }, { status: statusCode });
  }

  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}

const lineConfig = {
  channelAccessToken: process.env.LINE_CHANNEL_ACCESS_TOKEN!,
  channelSecret: process.env.LINE_CHANNEL_SECRET!,
};
const client = new messagingApi.MessagingApiClient(lineConfig);

// Supabaseクライアント
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!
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
  try {
    const body = await req.text();
    const isValid = validateSignature(
      body,
      req.headers.get("x-line-signature")
    );
    if (!isValid) {
      throw new APIError(403, "Invalid signature", {
        operation: "signature_validation",
      });
    }

    const parsed = JSON.parse(body);
    const events: WebhookEvent[] = parsed.events;

    for (const event of events) {
      if (event.type === "message" && event.message.type === "text") {
        const userId = event.source.userId!;
        const userMessage = event.message.text;

        try {
          await processMessage(userId, userMessage, event.replyToken);
        } catch (error) {
          return handleError(error, {
            operation: "process_message",
            userId,
            details: { message: userMessage },
          });
        }
      }
    }

    return NextResponse.json({ status: "ok" }, { status: 200 });
  } catch (error) {
    return handleError(error, { operation: "webhook_handler" });
  }
}

async function getConversationId(userId: string): Promise<string | undefined> {
  const { data: convData, error: convError } = await supabase
    .from("conversation_meta")
    .select("conversation_id")
    .eq("user_id", userId)
    .single();

  if (convError && convError.code !== "PGRST116") {
    throw convError;
  }

  return convData?.conversation_id;
}

async function saveUserMessage(userId: string, message: string): Promise<void> {
  const { error } = await supabase.from("conversations").insert({
    user_id: userId,
    role: "user",
    message: message,
  });

  if (error) {
    throw error;
  }
}

async function saveAssistantMessage(
  userId: string,
  message: string
): Promise<void> {
  const { error } = await supabase.from("conversations").insert({
    user_id: userId,
    role: "assistant",
    message: message,
  });

  if (error) {
    throw error;
  }
}

async function updateConversationId(
  userId: string,
  currentConversationId: string | undefined,
  newConversationId: string
): Promise<void> {
  if (!currentConversationId && newConversationId) {
    const { error } = await supabase.from("conversation_meta").insert({
      user_id: userId,
      conversation_id: newConversationId,
    });
    if (error) throw error;
  } else if (currentConversationId !== newConversationId && newConversationId) {
    const { error } = await supabase
      .from("conversation_meta")
      .update({ conversation_id: newConversationId })
      .eq("user_id", userId);
    if (error) throw error;
  }
}

async function callDifyAPI(
  userId: string,
  message: string,
  conversationId?: string
): Promise<{ answer: string; conversation_id: string }> {
  const response = await axios.post(
    `${process.env.DIFY_BASE_URL}/chat-messages`,
    {
      inputs: {},
      query: message,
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

  if (!response.data.answer) {
    throw new Error("Invalid response from Dify API: missing answer");
  }

  return {
    answer: response.data.answer,
    conversation_id: response.data.conversation_id,
  };
}

async function sendLineReply(
  replyToken: string,
  message: string
): Promise<void> {
  await client.replyMessage({
    replyToken,
    messages: [
      {
        type: "text",
        text: message,
      },
    ],
  });
}

async function processMessage(
  userId: string,
  userMessage: string,
  replyToken: string
) {
  let conversationId: string | undefined;

  try {
    conversationId = await getConversationId(userId);
  } catch (error) {
    throw new APIError(500, "Failed to fetch conversation metadata", {
      operation: "get_conversation_id",
      userId,
      details: error,
    });
  }

  try {
    await saveUserMessage(userId, userMessage);
  } catch (error) {
    throw new APIError(500, "Failed to save user message", {
      operation: "save_user_message",
      userId,
      details: error,
    });
  }

  let assistantMessage: string;
  let newConversationId: string;

  try {
    const difyResponse = await callDifyAPI(userId, userMessage, conversationId);
    assistantMessage = difyResponse.answer;
    newConversationId = difyResponse.conversation_id;
  } catch (error) {
    throw new APIError(500, "Failed to get AI response", {
      operation: "dify_api_call",
      userId,
      details: error,
    });
  }

  try {
    await updateConversationId(userId, conversationId, newConversationId);
  } catch (error) {
    throw new APIError(500, "Failed to update conversation metadata", {
      operation: "update_conversation_id",
      userId,
      details: error,
    });
  }

  try {
    await saveAssistantMessage(userId, assistantMessage);
  } catch (error) {
    throw new APIError(500, "Failed to save assistant message", {
      operation: "save_assistant_message",
      userId,
      details: error,
    });
  }

  try {
    await sendLineReply(replyToken, assistantMessage);
  } catch (error) {
    throw new APIError(500, "Failed to send LINE reply", {
      operation: "line_reply",
      userId,
      details: error,
    });
  }
}
