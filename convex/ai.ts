"use node";

import { v } from "convex/values";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

// ===================== Gemini =====================

type ChatMessage = { role: "user" | "assistant"; content: string };

// Override with: npx convex env set GEMINI_MODEL <model-name>
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";

function requireGeminiKey(): string {
  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    throw new Error(
      "GEMINI_API_KEY is not set. Run: npx convex env set GEMINI_API_KEY your-key"
    );
  }
  return key;
}

/**
 * One call to Gemini. `thinkingBudget` matters: on 2.5 models the model's
 * private reasoning is counted against maxOutputTokens, so an unbounded
 * budget can leave an empty or cut-off answer.
 */
async function callGemini(opts: {
  system?: string;
  contents: any[];
  maxTokens: number;
  temperature: number;
  json?: boolean;
  thinkingBudget?: number;
}): Promise<string> {
  const apiKey = requireGeminiKey();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`;

  const send = async (withThinking: boolean) => {
    const generationConfig: any = {
      maxOutputTokens: opts.maxTokens,
      temperature: opts.temperature,
    };
    if (opts.json) generationConfig.responseMimeType = "application/json";
    if (withThinking && opts.thinkingBudget !== undefined) {
      generationConfig.thinkingConfig = { thinkingBudget: opts.thinkingBudget };
    }
    const body: any = { contents: opts.contents, generationConfig };
    if (opts.system) body.systemInstruction = { parts: [{ text: opts.system }] };
    return await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  };

  let response = await send(true);
  // If this model rejects the thinking setting, retry once without it.
  if (response.status === 400 && opts.thinkingBudget !== undefined) {
    response = await send(false);
  }
  if (!response.ok) {
    throw new Error(`Gemini API error: ${response.status} ${await response.text()}`);
  }
  const data: any = await response.json();
  return (
    data.candidates?.[0]?.content?.parts
      ?.filter((p: any) => typeof p.text === "string" && !p.thought)
      .map((p: any) => p.text)
      .join("\n") || ""
  );
}

function toContents(messages: ChatMessage[]) {
  return messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));
}

function parseJsonLoose(text: string): any {
  const cleaned = text.replace(/```json/gi, "").replace(/```/g, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return JSON.parse(match[0]);
      } catch {
        return null;
      }
    }
    return null;
  }
}

// ===================== Languages =====================

const MIX =
  "Keep numbers, money amounts and technical business words in English where that is how traders normally say them.";

const LANGUAGE_INSTRUCTIONS: Record<string, string> = {
  english: "Respond in clear, plain English.",
  pidgin:
    "Respond in natural Nigerian Pidgin English, the way real traders talk ('abeg', 'e dey', 'na so', 'wetin', 'sha'). Not textbook Pidgin, not a translation.",
  yoruba: `Respond in Yorùbá with correct tone marks and under-dots (ẹ, ọ, ṣ). ${MIX}`,
  igbo: `Respond in Igbo (Standard Igbo, with ị, ọ, ụ, ṅ where needed). ${MIX}`,
  hausa: `Respond in Hausa (standard Boko spelling, with ɓ, ɗ, ƙ, 'y where needed). ${MIX}`,
  fulfulde: `Respond in Fulfulde (Nigerian Fulani). If you are not sure of a word, use the Hausa or English word rather than inventing one. ${MIX}`,
  kanuri: `Respond in Kanuri. If you are not sure of a word, use the Hausa or English word rather than inventing one. ${MIX}`,
  tiv: `Respond in Tiv. If you are not sure of a word, use the English word rather than inventing one. ${MIX}`,
  efik: `Respond in Efik/Ibibio. If you are not sure of a word, use the English word rather than inventing one. ${MIX}`,
  edo: `Respond in Edo (Bini). If you are not sure of a word, use the English or Pidgin word rather than inventing one. ${MIX}`,
  urhobo: `Respond in Urhobo. If you are not sure of a word, use the English or Pidgin word rather than inventing one. ${MIX}`,
  ijaw: `Respond in Izon (Ijaw). If you are not sure of a word, use the English or Pidgin word rather than inventing one. ${MIX}`,
  igala: `Respond in Igala. If you are not sure of a word, use the English word rather than inventing one. ${MIX}`,
  nupe: `Respond in Nupe. If you are not sure of a word, use the Hausa or English word rather than inventing one. ${MIX}`,
  chinese:
    "用简体中文回答,语气自然、口语化,像懂生意的朋友。金额一律用奈拉(₦)表示;货物、报关、批发等用中国商人常用的说法。",
  chinese_traditional:
    "用繁體中文回答,語氣自然、口語化,像懂生意的朋友。金額一律用奈拉(₦)表示;貨物、報關、批發等用商人常用的說法。",
};

function languageInstruction(language: string): string {
  const base = LANGUAGE_INSTRUCTIONS[language] || LANGUAGE_INSTRUCTIONS.english;
  return `${base}
That is the user's default language. If the user writes to you in a different language, or mixes languages (for example Pidgin with Yorùbá, or English with Chinese), understand it and reply in the language they just used.`;
}

function formatNaira(kobo: number): string {
  return `₦${(kobo / 100).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
}

// ===================== Chat prompt =====================

function buildSystemPrompt(opts: {
  business: any;
  stats: any | null;
  transactions: any[];
  inventory: any[];
  customers: any[];
  language: string;
  canViewMoney: boolean;
  role: string;
}) {
  const { business, stats, transactions, inventory, customers, canViewMoney } = opts;

  const inventorySummary = inventory
    .slice(0, 40)
    .map(
      (i) =>
        `- ${i.name}: ${i.quantity} ${i.unit || "units"} @ ${formatNaira(i.sellingPrice)}${
          canViewMoney ? ` (cost ${formatNaira(i.costPrice)})` : ""
        }${i.producer ? ` [from ${i.producer}]` : ""}${
          i.lowStockThreshold && i.quantity <= i.lowStockThreshold ? " LOW STOCK" : ""
        }`
    )
    .join("\n");

  const head = `You are Sabi, an AI business assistant built for African small businesses. You are talking to a ${opts.role.replace("_", " ")} at ${business.name} (${business.type}${business.location ? `, ${business.location}` : ""}).

You behave like a sharp, caring business manager: friendly, direct, quick with numbers. You understand Nigerian trade talk: balance, dash, waybill, POS charge, transfer alert, supplier credit, clearing goods, customer owing.

LANGUAGE: ${languageInstruction(opts.language)}

FORMATTING:
- Keep replies short and conversational, like WhatsApp.
- Quote money as ₦ amounts.
- No headings or long lists. One or two short bullets at most.
- Only use the figures given below. If the records do not answer the question, say so and say what to record next time. Never invent numbers.`;

  if (!canViewMoney) {
    return `${head}

IMPORTANT: this person's role does NOT allow them to see the business's money (revenue, profit, expenses, cost prices, debts). You have not been given those figures. If they ask, say politely that their role does not include that and they should ask the owner.

PRODUCTS IN STOCK:
${inventorySummary || "(no items added yet)"}

You can help with product knowledge, selling prices, adverts, customer messages and marketing ideas.`;
  }

  const recentTxns = transactions
    .slice(0, 20)
    .map(
      (t) =>
        `- ${new Date(t.date).toLocaleDateString("en-NG")}: ${t.type === "revenue" && t.amount >= 0 ? "+" : "-"}${formatNaira(Math.abs(t.amount))} (${t.amount < 0 ? "RETURN/REFUND: " : ""}${t.description}${t.category ? `, ${t.category}` : ""})`
    )
    .join("\n");
  const debtors = customers
    .filter((c) => c.debt > 0)
    .slice(0, 10)
    .map((c) => `- ${c.name}: owes ${formatNaira(c.debt)}`)
    .join("\n");

  return `${head}

LAST 30 DAYS:
- Revenue: ${formatNaira(stats.revenue)}
- Expenses: ${formatNaira(stats.expenses)}
- Net profit: ${formatNaira(stats.profit)}
- Today's revenue: ${formatNaira(stats.revenueToday)}
- Today's profit: ${formatNaira(stats.profitToday)}
- Transactions: ${stats.transactionCount}
- Customers: ${stats.customerCount}
- Total customer debt: ${formatNaira(stats.totalDebt)}
- Inventory value (cost): ${formatNaira(stats.inventoryValue)}
- Low stock items: ${stats.lowStockCount}

RECENT TRANSACTIONS:
${recentTxns || "(none yet)"}

INVENTORY:
${inventorySummary || "(no items added yet)"}

CUSTOMERS WITH DEBT:
${debtors || "(no debtors)"}

You can answer questions, give advice, suggest pricing, flag risks, draft adverts and explain numbers. You cannot change the records yourself: tell them which button in the app to use.`;
}

// ===================== Receipt reading =====================

async function fetchFileAsBase64(
  url: string
): Promise<{ base64: string; mimeType: string }> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not fetch file: ${res.status}`);
  const mimeType = (res.headers.get("content-type") || "image/jpeg").split(";")[0];
  const buf = await res.arrayBuffer();
  return { base64: Buffer.from(buf).toString("base64"), mimeType };
}

const RECEIPT_INSTRUCTION = `You read receipts, invoices, supply slips and delivery notes for African small businesses. The document may be printed or HANDWRITTEN, a photo taken at an angle, or a PDF, in any language: English, Nigerian Pidgin, Yorùbá, Igbo, Hausa, Chinese (Simplified or Traditional, including Chinese supplier invoices / 送货单 / 发票 / 报价单), or others.

Work like a careful bookkeeper:
1. Read every line item row by row. Do not skip rows and do not merge rows.
2. Copy numbers exactly as written. Watch for: commas as thousand separators (25,000 = 25000), "k" meaning thousand (25k = 25000), handwritten 1/7, 0/6, 5/S, and Chinese numerals (一二三四五六七八九十百千万, and financial forms 壹贰叁肆伍陆柒捌玖拾佰仟).
3. For each row give quantity, unit price and line total. If the row shows only two of the three, work out the third.
4. Check your own work: quantity x unit price should equal the line total, and the line totals plus any tax/transport minus any discount should equal the grand total. If it does not add up, re-read the digits before answering.
5. If a digit or word is genuinely unreadable, use null and list it in "unclear". Never guess and never invent a number.
6. Translate item names into plain English a Nigerian trader would use, and keep the original wording in "originalName" when it was not English.

Return JSON in exactly this shape:
{
  "detectedLanguage": "english|pidgin|yoruba|igbo|hausa|chinese|other",
  "documentType": "expense_receipt|supplier_invoice|sales_receipt|delivery_note|unknown",
  "handwritten": true|false,
  "vendor": string|null,
  "date": "YYYY-MM-DD"|null,
  "currency": "NGN|USD|CNY|GBP|EUR|other",
  "paymentMethod": "cash|transfer|pos|credit"|null,
  "subtotal": number|null,
  "tax": number|null,
  "transport": number|null,
  "discount": number|null,
  "total": number|null,
  "items": [
    { "name": string, "originalName": string|null, "quantity": number, "unit": string|null, "unitPrice": number|null, "lineTotal": number|null, "confidence": "high"|"low" }
  ],
  "unclear": [string],
  "notes": string|null
}

Rules:
- All amounts are plain numbers in MAJOR units (naira, yuan, dollars), no currency symbols, no commas.
- ¥ / 元 / RMB means CNY. ₦ / N / NGN means NGN. If no currency is shown and the document is Nigerian, use NGN.
- Mark an item "low" confidence if any of its digits were hard to read.
- "transport" covers delivery, waybill, loading and freight charges.`;

function num(x: any): number | null {
  if (x === null || x === undefined || x === "") return null;
  if (typeof x === "number") return isFinite(x) ? x : null;
  const n = parseFloat(String(x).replace(/[^0-9.\-]/g, ""));
  return isNaN(n) ? null : n;
}

function near(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(1, Math.abs(b) * 0.01);
}

/**
 * Arithmetic check on what the AI read. Fills in a missing third number per
 * row, and lists anything that does not add up so the user can see it.
 */
function checkReceipt(parsed: any): { warnings: string[]; itemsSum: number } {
  const warnings: string[] = [];
  const items: any[] = Array.isArray(parsed.items) ? parsed.items : [];
  let itemsSum = 0;

  for (const it of items) {
    it.quantity = num(it.quantity) ?? 1;
    it.unitPrice = num(it.unitPrice);
    it.lineTotal = num(it.lineTotal);
    if (it.unitPrice !== null && it.lineTotal === null) {
      it.lineTotal = Math.round(it.quantity * it.unitPrice * 100) / 100;
    } else if (it.unitPrice === null && it.lineTotal !== null && it.quantity > 0) {
      it.unitPrice = Math.round((it.lineTotal / it.quantity) * 100) / 100;
    } else if (it.unitPrice !== null && it.lineTotal !== null) {
      if (!near(it.quantity * it.unitPrice, it.lineTotal)) {
        it.confidence = "low";
        warnings.push(
          `"${it.name}": ${it.quantity} x ${it.unitPrice} does not equal the line total ${it.lineTotal}.`
        );
      }
    } else {
      it.confidence = "low";
      warnings.push(`"${it.name}": the price could not be read.`);
    }
    itemsSum += it.lineTotal ?? 0;
  }
  parsed.items = items;

  for (const key of ["subtotal", "tax", "transport", "discount", "total"]) {
    parsed[key] = num(parsed[key]);
  }

  if (parsed.total !== null && items.length > 0) {
    const expected =
      itemsSum + (parsed.tax ?? 0) + (parsed.transport ?? 0) - (parsed.discount ?? 0);
    // Some receipts already include tax in the line prices.
    if (!near(expected, parsed.total) && !near(itemsSum, parsed.total)) {
      warnings.push(
        `The items add up to ${Math.round(expected * 100) / 100} but the receipt total says ${parsed.total}.`
      );
    }
  } else if (parsed.total === null && items.length > 0) {
    parsed.total =
      Math.round(
        (itemsSum + (parsed.tax ?? 0) + (parsed.transport ?? 0) - (parsed.discount ?? 0)) * 100
      ) / 100;
    warnings.push("No total was readable, so it was added up from the items.");
  }

  if (Array.isArray(parsed.unclear)) {
    for (const u of parsed.unclear.slice(0, 5)) warnings.push(`Unclear: ${u}`);
  }
  return { warnings, itemsSum };
}

async function readReceipt(
  file: { base64: string; mimeType: string },
  retryHint?: string
): Promise<any> {
  const parts: any[] = [
    { text: RECEIPT_INSTRUCTION },
    { inlineData: { mimeType: file.mimeType, data: file.base64 } },
  ];
  if (retryHint) parts.push({ text: retryHint });
  const raw = await callGemini({
    contents: [{ role: "user", parts }],
    maxTokens: 8192,
    temperature: 0,
    json: true,
    thinkingBudget: 2048,
  });
  return parseJsonLoose(raw);
}

// ===================== Access =====================

async function requireAccess(ctx: any, businessId: Id<"businesses">, permission: string) {
  const access: { userId: Id<"users">; role: string; permissions: string[] } | null =
    await ctx.runQuery(internal.businesses._internalAccess, { businessId });
  if (!access) throw new Error("You don't have access to this business");
  if (!access.permissions.includes(permission)) {
    throw new Error(`Your role (${access.role}) does not allow this action`);
  }
  return access;
}

// ===================== Public actions =====================

export const chat = action({
  args: {
    businessId: v.id("businesses"),
    conversationId: v.optional(v.id("conversations")),
    message: v.string(),
    language: v.optional(v.string()),
    model: v.optional(v.string()), // ignored; Gemini-only
  },
  handler: async (
    ctx,
    args
  ): Promise<{ conversationId: Id<"conversations">; message: string }> => {
    const access = await requireAccess(ctx, args.businessId, "use_assistant");
    const canViewMoney = access.permissions.includes("view_revenue");

    const business: any = await ctx.runQuery(internal.businesses._internalGet, {
      id: args.businessId,
    });
    if (!business) throw new Error("Business not found");

    const inventory: any[] = await ctx.runQuery(internal.inventory._internalList, {
      businessId: args.businessId,
    });

    // Money figures are only loaded for roles allowed to see them.
    let stats: any = null;
    let transactions: any[] = [];
    let customers: any[] = [];
    if (canViewMoney) {
      stats = await ctx.runQuery(internal.businesses._internalStats, {
        businessId: args.businessId,
      });
      transactions = await ctx.runQuery(internal.transactions._internalRecent, {
        businessId: args.businessId,
        limit: 30,
      });
      customers = await ctx.runQuery(internal.customers._internalList, {
        businessId: args.businessId,
      });
    }

    let conversationId: Id<"conversations"> | undefined = args.conversationId;
    if (!conversationId) {
      conversationId = await ctx.runMutation(internal.conversations._internalCreate, {
        userId: access.userId,
        businessId: args.businessId,
        language: args.language,
        title: args.message.slice(0, 60),
      });
    }

    const history: any[] = await ctx.runQuery(
      internal.conversations._internalMessages,
      { conversationId: conversationId! }
    );

    await ctx.runMutation(internal.conversations._internalAddMessage, {
      conversationId: conversationId!,
      role: "user",
      content: args.message,
    });

    const system = buildSystemPrompt({
      business,
      stats,
      transactions,
      inventory,
      customers,
      language: args.language || "english",
      canViewMoney,
      role: access.role,
    });

    const messages: ChatMessage[] = [
      ...history.slice(-30).map((m: any) => ({ role: m.role, content: m.content })),
      { role: "user" as const, content: args.message },
    ];

    const reply =
      (await callGemini({
        system,
        contents: toContents(messages),
        maxTokens: 2048,
        temperature: 0.6,
        thinkingBudget: 0,
      })) || "Sorry, I could not answer that just now. Please try again.";

    await ctx.runMutation(internal.conversations._internalAddMessage, {
      conversationId: conversationId!,
      role: "assistant",
      content: reply,
      metadata: { provider: "gemini" },
    });

    return { conversationId: conversationId!, message: reply };
  },
});

const CHANNEL_GUIDE: Record<string, string> = {
  whatsapp:
    "WhatsApp status/broadcast: 3-5 short lines, at most 2 emojis, ends with a clear call to action such as 'Send a message to order'. No hashtags.",
  instagram:
    "Instagram caption: a hook first line, 2-3 short lines of body, a call to action. Hashtags go in the hashtags field, not the caption (give exactly 5).",
  facebook:
    "Facebook post: conversational, 2-3 short paragraphs, ends with a call to action. Give at most 3 hashtags.",
  tiktok:
    "TikTok: a caption under 150 characters with a hook, plus hashtags (give 4-5). Punchy and young.",
  x: "X (Twitter): under 240 characters including the call to action. Give at most 2 hashtags.",
  general: "General advert usable anywhere: 3-4 short lines and a call to action. Give 3-5 hashtags.",
};

/**
 * Writes an advert for a product: a short poster headline, the caption for
 * the chosen platform, and hashtags.
 */
export const generateAdvert = action({
  args: {
    businessId: v.id("businesses"),
    productName: v.string(),
    channel: v.string(),
    price: v.optional(v.string()), // already formatted, e.g. "₦4,500"
    offer: v.optional(v.string()), // e.g. "Buy 2 get 1 free till Friday"
    contact: v.optional(v.string()),
    language: v.optional(v.string()),
    tone: v.optional(v.string()),
  },
  handler: async (
    ctx,
    args
  ): Promise<{ headline: string; caption: string; hashtags: string[] }> => {
    await requireAccess(ctx, args.businessId, "generate_adverts");
    const business: any = await ctx.runQuery(internal.businesses._internalGet, {
      id: args.businessId,
    });
    if (!business) throw new Error("Business not found");

    const system = `You write adverts for ${business.name}, a ${business.type}${business.location ? ` in ${business.location}` : ""}. Your adverts sound like a real local business owner wrote them: warm, confident, specific. Never sound like a robot or a template.

LANGUAGE: ${LANGUAGE_INSTRUCTIONS[args.language || "english"] || LANGUAGE_INSTRUCTIONS.english}
TONE: ${args.tone || "friendly"}
PLATFORM: ${CHANNEL_GUIDE[args.channel] || CHANNEL_GUIDE.general}

Rules:
- Only state facts you were given. Do not invent prices, discounts, delivery promises, guarantees or health claims.
- If a price is given, include it. If an offer is given, make it the hook.
- If a contact is given, put it in the call to action.

Return JSON: { "headline": string, "caption": string, "hashtags": [string] }
- "headline": at most 6 words, for printing big on a poster. No emojis.
- "caption": the text to post.
- "hashtags": without the # sign, no spaces.`;

    const brief = [
      `Product: ${args.productName}`,
      args.price ? `Price: ${args.price}` : null,
      args.offer ? `Offer: ${args.offer}` : null,
      args.contact ? `Contact to order: ${args.contact}` : null,
    ]
      .filter(Boolean)
      .join("\n");

    const raw = await callGemini({
      system,
      contents: [{ role: "user", parts: [{ text: brief }] }],
      maxTokens: 1024,
      temperature: 0.9,
      json: true,
      thinkingBudget: 0,
    });
    const parsed = parseJsonLoose(raw);
    if (!parsed || !parsed.caption) {
      throw new Error("Could not write the advert. Please try again.");
    }
    return {
      headline: String(parsed.headline || args.productName),
      caption: String(parsed.caption),
      hashtags: Array.isArray(parsed.hashtags)
        ? parsed.hashtags.map((h: any) => String(h).replace(/^#/, "").replace(/\s+/g, "")).slice(0, 5)
        : [],
    };
  },
});

/**
 * Reads an uploaded receipt / invoice (photo or PDF). Reads it, checks the
 * arithmetic, and if it does not add up reads it a second time before
 * handing the draft to the user to confirm.
 */
export const processReceipt = action({
  args: { receiptId: v.id("receipts"), model: v.optional(v.string()) },
  handler: async (ctx, args): Promise<{ ok: boolean; extracted?: any; error?: string }> => {
    const receipt: any = await ctx.runQuery(internal.receipts._internalGet, {
      id: args.receiptId,
    });
    if (!receipt) throw new Error("Receipt not found");
    await requireAccess(ctx, receipt.businessId, "upload_receipts");

    const fail = async (error: string, shown: string) => {
      await ctx.runMutation(internal.receipts._internalSetStatus, {
        id: args.receiptId,
        status: "failed",
        error: error.slice(0, 300),
      });
      return { ok: false, error: shown };
    };

    await ctx.runMutation(internal.receipts._internalSetStatus, {
      id: args.receiptId,
      status: "processing",
    });

    const fileUrl: string | null = await ctx.runQuery(
      internal.receipts._internalGetImageUrl,
      { storageId: receipt.storageId }
    );
    if (!fileUrl) return await fail("File not found in storage", "File not found");

    let parsed: any = null;
    let check = { warnings: [] as string[], itemsSum: 0 };
    let passes = 1;
    try {
      const file = await fetchFileAsBase64(fileUrl);
      parsed = await readReceipt(file);
      if (parsed) check = checkReceipt(parsed);

      // Second look if the first reading failed or does not add up.
      const doesNotAddUp = check.warnings.some(
        (w) => w.includes("does not equal") || w.includes("add up to")
      );
      if (!parsed || doesNotAddUp) {
        passes = 2;
        const second = await readReceipt(
          file,
          parsed
            ? `A first reading of this document gave these problems:\n${check.warnings.join(
                "\n"
              )}\nRead the document again from scratch, digit by digit, paying special attention to those rows. Do not force the numbers to add up: report what is actually written.`
            : "Read the document carefully and return the JSON."
        );
        if (second) {
          const secondCheck = checkReceipt(second);
          if (!parsed || secondCheck.warnings.length <= check.warnings.length) {
            parsed = second;
            check = secondCheck;
          }
        }
      }
    } catch (err: any) {
      return await fail(err.message || "Reading failed", err.message || "Reading failed");
    }

    if (!parsed) {
      return await fail(
        "Could not parse AI output",
        "Could not read this clearly. Try a sharper, well-lit photo taken straight on."
      );
    }

    parsed.checks = {
      warnings: check.warnings,
      itemsSum: Math.round(check.itemsSum * 100) / 100,
      verified: check.warnings.length === 0,
      passes,
    };

    await ctx.runMutation(internal.receipts._internalSetStatus, {
      id: args.receiptId,
      status: "extracted",
      extracted: parsed,
      detectedLanguage: parsed.detectedLanguage,
    });

    return { ok: true, extracted: parsed };
  },
});

export const availableModels = action({
  args: {},
  handler: async (): Promise<{ gemini: boolean; anthropic: boolean }> => ({
    gemini: !!process.env.GEMINI_API_KEY,
    anthropic: false,
  }),
});
