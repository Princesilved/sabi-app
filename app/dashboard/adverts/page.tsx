"use client";

import { useEffect, useRef, useState } from "react";
import { useAction, useQuery } from "convex/react";
import { loadImageFromUrl } from "@/lib/image";
import { api } from "@/convex/_generated/api";
import { useBusiness } from "@/components/dashboard/business-context";
import { formatNaira } from "@/lib/currency";
import { LANGUAGES } from "@/lib/languages";
import { toast } from "sonner";
import {
  Copy,
  Download,
  ImagePlus,
  Loader2,
  Megaphone,
  RefreshCw,
  Share2,
  Sparkles,
} from "lucide-react";

// ---------- options ----------

const CHANNELS = [
  { value: "whatsapp", label: "WhatsApp", size: "story" },
  { value: "instagram", label: "Instagram", size: "square" },
  { value: "facebook", label: "Facebook", size: "square" },
  { value: "tiktok", label: "TikTok", size: "story" },
  { value: "x", label: "X", size: "wide" },
] as const;

const SIZES: Record<string, { label: string; w: number; h: number }> = {
  square: { label: "Square post (1080×1080)", w: 1080, h: 1080 },
  story: { label: "Status / Story (1080×1920)", w: 1080, h: 1920 },
  wide: { label: "Wide (1200×630)", w: 1200, h: 630 },
};

const TONES = ["friendly", "energetic", "premium", "market-style", "funny"];

const STYLES: Record<
  string,
  { label: string; bg: string; text: string; accent: string; onAccent: string; muted: string }
> = {
  jollof: { label: "Bold", bg: "#D44621", text: "#FFFFFF", accent: "#F2EDE3", onAccent: "#1A1612", muted: "rgba(255,255,255,0.75)" },
  cream: { label: "Clean", bg: "#F2EDE3", text: "#1A1612", accent: "#D44621", onAccent: "#FFFFFF", muted: "rgba(26,22,18,0.6)" },
  dark: { label: "Dark", bg: "#14110E", text: "#F2EDE3", accent: "#E85A36", onAccent: "#FFFFFF", muted: "rgba(242,237,227,0.6)" },
};

// ---------- poster drawing ----------

type PosterData = {
  size: string;
  style: string;
  businessName: string;
  headline: string;
  productName: string;
  price: string;
  offer: string;
  contact: string;
  image: HTMLImageElement | null;
};

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Draws wrapped text, shrinking the font until it fits in maxLines. Returns the y after the block. */
function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  opts: { family: string; weight?: string; size: number; minSize: number; maxLines: number; lineHeight: number; color: string; draw: boolean }
): number {
  if (!text) return y;
  let size = opts.size;
  let lines: string[] = [];
  while (size >= opts.minSize) {
    ctx.font = `${opts.weight || "400"} ${size}px ${opts.family}`;
    lines = wrapLines(ctx, text, maxWidth);
    if (lines.length <= opts.maxLines && lines.every((l) => ctx.measureText(l).width <= maxWidth)) break;
    size -= 4;
  }
  lines = lines.slice(0, opts.maxLines);
  ctx.fillStyle = opts.color;
  ctx.textBaseline = "top";
  for (const l of lines) {
    if (opts.draw) ctx.fillText(l, x, y);
    y += size * opts.lineHeight;
  }
  return y;
}

function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const scale = Math.max(w / img.width, h / img.height);
  const sw = w / scale;
  const sh = h / scale;
  ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
}

function drawPoster(canvas: HTMLCanvasElement, d: PosterData) {
  const { w, h } = SIZES[d.size];
  const st = STYLES[d.style];
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const s = Math.sqrt(w * h) / 1080; // overall scale
  const pad = 72 * s;
  const SERIF = '"Instrument Serif", Georgia, serif';
  const SANS = '"DM Sans", system-ui, sans-serif';
  const wide = w > h;

  ctx.fillStyle = st.bg;
  ctx.fillRect(0, 0, w, h);

  // Text area (everything except the photo)
  let tx = pad;
  let ty = pad;
  let tw = w - pad * 2;
  let bottom = h - pad;

  if (d.image) {
    if (wide) {
      const iw = w * 0.45;
      drawCover(ctx, d.image, 0, 0, iw, h);
      tx = iw + pad * 0.8;
      tw = w - tx - pad;
    } else {
      const ih = h * (d.size === "story" ? 0.5 : 0.46);
      drawCover(ctx, d.image, 0, 0, w, ih);
      ty = ih + pad * 0.7;
    }
  }

  // Contact line pinned to the bottom
  if (d.contact) {
    let size = 32 * s;
    ctx.font = `500 ${size}px ${SANS}`;
    while (ctx.measureText(d.contact).width > tw && size > 18 * s) {
      size -= 2;
      ctx.font = `500 ${size}px ${SANS}`;
    }
    ctx.fillStyle = st.text;
    ctx.textBaseline = "bottom";
    ctx.fillText(d.contact, tx, bottom);
    bottom -= size * 1.9;
  }

  const hasImage = !!d.image;
  const showProduct =
    !!d.headline && !!d.productName && d.headline.toLowerCase() !== d.productName.toLowerCase();

  // Lays out the text block at scale f. With draw=false it only measures,
  // so we can shrink everything until it fits above the contact line.
  const block = (f: number, draw: boolean): number => {
    const k = s * f;
    let y = ty;

    if (draw) {
      ctx.font = `600 ${30 * k}px ${SANS}`;
      ctx.fillStyle = st.muted;
      ctx.textBaseline = "top";
      ctx.fillText(d.businessName.toUpperCase(), tx, y, tw);
    }
    y += 30 * k * 1.9;

    y = fitText(ctx, d.headline || d.productName, tx, y, tw, {
      family: SERIF,
      size: (hasImage ? 96 : 132) * k,
      minSize: 40 * k,
      maxLines: 4,
      lineHeight: 1.04,
      color: st.text,
      draw,
    });
    y += 18 * k;

    if (showProduct) {
      y = fitText(ctx, d.productName, tx, y, tw, {
        family: SANS,
        weight: "500",
        size: 40 * k,
        minSize: 26 * k,
        maxLines: 2,
        lineHeight: 1.25,
        color: st.muted,
        draw,
      });
      y += 14 * k;
    }

    if (d.price) {
      y = fitText(ctx, d.price, tx, y, tw, {
        family: SERIF,
        size: 120 * k,
        minSize: 50 * k,
        maxLines: 1,
        lineHeight: 1.1,
        color: st.accent,
        draw,
      });
      y += 10 * k;
    }

    if (d.offer) {
      let size = 34 * k;
      ctx.font = `600 ${size}px ${SANS}`;
      while (ctx.measureText(d.offer).width > tw - 56 * k && size > 16 * k) {
        size -= 2;
        ctx.font = `600 ${size}px ${SANS}`;
      }
      const bw = Math.min(tw, ctx.measureText(d.offer).width + 56 * k);
      const bh = size * 2;
      y += 8 * k;
      if (draw) {
        ctx.fillStyle = st.accent;
        ctx.beginPath();
        ctx.roundRect(tx, y, bw, bh, bh / 2);
        ctx.fill();
        ctx.fillStyle = st.onAccent;
        ctx.textBaseline = "middle";
        ctx.fillText(d.offer, tx + 28 * k, y + bh / 2 + size * 0.05, tw - 56 * k);
      }
      y += bh;
    }
    return y;
  };

  let f = 1;
  for (let i = 0; i < 12 && block(f, false) > bottom; i++) f *= 0.92;
  block(f, true);
}

// ---------- page ----------

export default function AdvertStudioPage() {
  const { businessId, businessName, can } = useBusiness();
  const me = useQuery(api.users.me);
  const inventory = useQuery(
    api.inventory.list,
    businessId && can("view_inventory") ? { businessId } : "skip"
  );
  const generate = useAction(api.ai.generateAdvert);

  const [productId, setProductId] = useState("");
  const [productName, setProductName] = useState("");
  const [price, setPrice] = useState("");
  const [offer, setOffer] = useState("");
  const [contact, setContact] = useState("");
  const [channel, setChannel] = useState<string>("whatsapp");
  const [size, setSize] = useState("story");
  const [style, setStyle] = useState("jollof");
  const [tone, setTone] = useState("friendly");
  const [language, setLanguage] = useState("english");
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  // "stock" = the photo saved with the stock item, "upload" = picked here
  const [imageSource, setImageSource] = useState<"stock" | "upload" | null>(null);

  const [headline, setHeadline] = useState("");
  const [caption, setCaption] = useState("");
  const [hashtags, setHashtags] = useState<string[]>([]);
  const [writing, setWriting] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);

  // Defaults from the account
  useEffect(() => {
    if (me?.preferredLanguage) setLanguage(me.preferredLanguage);
    if (me?.phone) setContact((c) => c || `Call / WhatsApp ${me.phone}`);
  }, [me]);

  // Redraw the poster whenever anything on it changes
  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      try {
        await Promise.all([
          document.fonts.load('96px "Instrument Serif"'),
          document.fonts.load('600 30px "DM Sans"'),
        ]);
      } catch {
        /* fall back to system fonts */
      }
      if (cancelled || !canvasRef.current) return;
      drawPoster(canvasRef.current, {
        size,
        style,
        businessName: businessName || "",
        headline,
        productName: productName || "Your product",
        price,
        offer,
        contact,
        image,
      });
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [size, style, businessName, headline, productName, price, offer, contact, image]);

  if (!businessId) return null;

  if (!can("generate_adverts")) {
    return (
      <div className="px-6 lg:px-10 py-8 max-w-3xl">
        <h1 className="font-display text-4xl mb-3">Advert Studio</h1>
        <p className="text-[var(--text-muted)]">
          Your role doesn't include creating adverts.
        </p>
      </div>
    );
  }

  const pickProduct = (id: string) => {
    setProductId(id);
    const p = inventory?.find((i: any) => i._id === id);
    if (p) {
      setProductName(p.name);
      setPrice(formatNaira(p.sellingPrice));
      // Use the photo saved with this stock item, unless the user already
      // picked a different picture for this advert.
      if (p.imageUrl && imageSource !== "upload") {
        loadImageFromUrl(p.imageUrl)
          .then((img) => {
            setImage(img);
            setImageSource("stock");
          })
          .catch(() =>
            toast.error("Could not load this item's stock photo. You can add one below.")
          );
      } else if (!p.imageUrl && imageSource === "stock") {
        setImage(null);
        setImageSource(null);
      }
    }
  };

  const pickChannel = (value: string) => {
    setChannel(value);
    const c = CHANNELS.find((x) => x.value === value);
    if (c) setSize(c.size);
  };

  const onPhoto = (file: File | undefined) => {
    if (!file) return;
    const img = new Image();
    img.onload = () => {
      setImage(img);
      setImageSource("upload");
    };
    img.src = URL.createObjectURL(file);
  };

  const write = async () => {
    if (!productName.trim()) return toast.error("Choose or type a product first");
    setWriting(true);
    try {
      const res = await generate({
        businessId,
        productName: productName.trim(),
        channel,
        price: price || undefined,
        offer: offer || undefined,
        contact: contact || undefined,
        language,
        tone,
      });
      setHeadline(res.headline);
      setCaption(res.caption);
      setHashtags(res.hashtags);
    } catch (e: any) {
      toast.error(e.message || "Could not write the advert");
    } finally {
      setWriting(false);
    }
  };

  const fullCaption =
    caption + (hashtags.length ? `\n\n${hashtags.map((h) => `#${h}`).join(" ")}` : "");

  const posterBlob = (): Promise<Blob | null> =>
    new Promise((resolve) => canvasRef.current?.toBlob(resolve, "image/png"));

  const fileName = `${(productName || "advert").replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${size}.png`;

  const download = async () => {
    const blob = await posterBlob();
    if (!blob) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const copyCaption = async () => {
    try {
      await navigator.clipboard.writeText(fullCaption);
      toast.success("Caption copied");
    } catch {
      toast.error("Could not copy. Select the text and copy it by hand.");
    }
  };

  // Phone share sheet: sends the picture + caption straight into WhatsApp,
  // Instagram, TikTok, Facebook, or any other app installed on the phone.
  const shareNative = async () => {
    const blob = await posterBlob();
    if (!blob) return;
    const file = new File([blob], fileName, { type: "image/png" });
    const nav = navigator as any;
    if (nav.canShare && nav.canShare({ files: [file] })) {
      try {
        await navigator.clipboard.writeText(fullCaption).catch(() => {});
        await nav.share({ files: [file], text: fullCaption });
      } catch {
        /* user closed the share sheet */
      }
    } else {
      await download();
      await copyCaption();
      toast.message("Picture downloaded and caption copied. Open the app and paste.");
    }
  };

  // For apps that only accept uploads made inside the app itself.
  const downloadAndOpen = async (url: string) => {
    await download();
    await navigator.clipboard.writeText(fullCaption).catch(() => {});
    toast.success("Picture downloaded, caption copied. Upload and paste.");
    window.open(url, "_blank", "noopener");
  };

  const chip = (active: boolean) => ({
    borderColor: active ? "var(--jollof)" : "var(--border)",
    background: active ? "rgba(212,70,33,0.06)" : "transparent",
  });

  return (
    <div className="px-6 lg:px-10 py-8 max-w-6xl">
      <div className="mb-8">
        <div className="text-xs uppercase tracking-widest text-jollof font-medium mb-2">
          Advert Studio
        </div>
        <h1 className="font-display text-5xl leading-none">
          Turn your stock <span className="italic">into adverts.</span>
        </h1>
        <p className="text-[var(--text-muted)] text-sm mt-3 max-w-lg">
          Pick a product, add a photo, and Sabi writes the words and designs the
          picture. Then send it to WhatsApp, Instagram, Facebook, TikTok or X.
        </p>
      </div>

      <div className="grid lg:grid-cols-2 gap-8">
        {/* ---- Left: the brief ---- */}
        <div className="space-y-5">
          <div className="sabi-card space-y-4">
            <div>
              <label className="sabi-label">Product</label>
              {inventory && inventory.length > 0 && (
                <select
                  className="sabi-input mb-2"
                  value={productId}
                  onChange={(e) => pickProduct(e.target.value)}
                >
                  <option value="">Pick from your stock…</option>
                  {inventory
                    .filter((p: any) => p.quantity > 0)
                    .map((p: any) => (
                      <option key={p._id} value={p._id}>
                        {p.name} ({p.quantity} {p.unit || "left"})
                      </option>
                    ))}
                </select>
              )}
              <input
                className="sabi-input"
                placeholder="Or type what you are advertising"
                value={productName}
                onChange={(e) => {
                  setProductName(e.target.value);
                  setProductId("");
                }}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="sabi-label">Price shown</label>
                <input
                  className="sabi-input"
                  placeholder="e.g. ₦4,500"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                />
              </div>
              <div>
                <label className="sabi-label">Offer (optional)</label>
                <input
                  className="sabi-input"
                  placeholder="e.g. Buy 2, get 1 free"
                  value={offer}
                  onChange={(e) => setOffer(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label className="sabi-label">How customers reach you</label>
              <input
                className="sabi-input"
                placeholder="e.g. WhatsApp 0803 000 0000"
                value={contact}
                onChange={(e) => setContact(e.target.value)}
              />
            </div>

            <div>
              <label className="sabi-label">Product photo (optional)</label>
              <input
                ref={photoRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => onPhoto(e.target.files?.[0])}
              />
              <div className="flex gap-2">
                <button onClick={() => photoRef.current?.click()} className="sabi-btn-secondary text-xs">
                  <ImagePlus className="w-4 h-4" /> {image ? "Change photo" : "Add photo"}
                </button>
                {image && (
                  <button
                    onClick={() => {
                      setImage(null);
                      setImageSource(null);
                    }}
                    className="sabi-btn-secondary text-xs"
                  >
                    Remove
                  </button>
                )}
              </div>
              <p className="text-xs text-[var(--text-muted)] mt-2">
                {imageSource === "stock"
                  ? "Using the photo saved with this stock item."
                  : productId && !image
                  ? "This item has no stock photo yet. Add one in Inventory and it will appear here automatically."
                  : "Items with a photo in Inventory fill this in for you."}
              </p>
            </div>
          </div>

          <div className="sabi-card space-y-4">
            <div>
              <label className="sabi-label">Where will you post it?</label>
              <div className="flex flex-wrap gap-2">
                {CHANNELS.map((c) => (
                  <button
                    key={c.value}
                    onClick={() => pickChannel(c.value)}
                    className="px-3 py-1.5 rounded-full text-sm border transition"
                    style={chip(channel === c.value)}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="sabi-label">Language</label>
                <select className="sabi-input" value={language} onChange={(e) => setLanguage(e.target.value)}>
                  {LANGUAGES.map((l) => (
                    <option key={l.value} value={l.value}>
                      {l.label}
                      {l.beta ? " (beta)" : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="sabi-label">Tone</label>
                <select className="sabi-input capitalize" value={tone} onChange={(e) => setTone(e.target.value)}>
                  {TONES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <button onClick={write} disabled={writing} className="sabi-btn-jollof w-full">
              {writing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : caption ? (
                <RefreshCw className="w-4 h-4" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              {writing ? "Writing…" : caption ? "Write another version" : "Write my advert"}
            </button>
          </div>

          {caption && (
            <div className="sabi-card space-y-3">
              <div>
                <label className="sabi-label">Headline on the picture</label>
                <input className="sabi-input" value={headline} onChange={(e) => setHeadline(e.target.value)} />
              </div>
              <div>
                <label className="sabi-label">Caption (edit it to sound like you)</label>
                <textarea
                  className="sabi-input"
                  rows={6}
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                />
                {hashtags.length > 0 && (
                  <p className="text-xs text-jollof mt-1">{hashtags.map((h) => `#${h}`).join(" ")}</p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* ---- Right: the poster + sending ---- */}
        <div className="space-y-5">
          <div className="sabi-card">
            <div className="flex flex-wrap gap-2 mb-4">
              {Object.entries(SIZES).map(([k, v]) => (
                <button
                  key={k}
                  onClick={() => setSize(k)}
                  className="px-3 py-1.5 rounded-full text-xs border transition"
                  style={chip(size === k)}
                >
                  {v.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2 mb-4">
              {Object.entries(STYLES).map(([k, v]) => (
                <button
                  key={k}
                  onClick={() => setStyle(k)}
                  className="px-3 py-1.5 rounded-full text-xs border transition flex items-center gap-2"
                  style={chip(style === k)}
                >
                  <span
                    className="w-3 h-3 rounded-full"
                    style={{ background: v.bg, border: "1px solid var(--border-strong)" }}
                  />
                  {v.label}
                </button>
              ))}
            </div>
            <div className="flex justify-center rounded-xl p-4" style={{ background: "var(--bg-deep)" }}>
              <canvas
                ref={canvasRef}
                className="rounded-lg shadow-lg"
                style={{ maxWidth: "100%", maxHeight: 520, width: "auto", height: "auto" }}
              />
            </div>
          </div>

          <div className="sabi-card">
            <div className="flex items-center gap-2 mb-3">
              <Megaphone className="w-4 h-4 text-jollof" />
              <h3 className="font-display text-xl">Send it out</h3>
            </div>
            <div className="grid grid-cols-2 gap-2 mb-3">
              <button onClick={shareNative} className="sabi-btn-jollof col-span-2">
                <Share2 className="w-4 h-4" /> Share picture + caption
              </button>
              <button onClick={download} className="sabi-btn-secondary text-xs">
                <Download className="w-4 h-4" /> Download picture
              </button>
              <button onClick={copyCaption} disabled={!caption} className="sabi-btn-secondary text-xs">
                <Copy className="w-4 h-4" /> Copy caption
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <a
                className="sabi-btn-secondary text-xs"
                href={`https://wa.me/?text=${encodeURIComponent(fullCaption)}`}
                target="_blank"
                rel="noreferrer"
              >
                WhatsApp (text)
              </a>
              <a
                className="sabi-btn-secondary text-xs"
                href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(fullCaption.slice(0, 270))}`}
                target="_blank"
                rel="noreferrer"
              >
                Post on X
              </a>
              <button onClick={() => downloadAndOpen("https://www.facebook.com/")} className="sabi-btn-secondary text-xs">
                Facebook
              </button>
              <button onClick={() => downloadAndOpen("https://www.instagram.com/")} className="sabi-btn-secondary text-xs">
                Instagram
              </button>
              <button onClick={() => downloadAndOpen("https://www.tiktok.com/upload")} className="sabi-btn-secondary text-xs">
                TikTok
              </button>
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-3">
              On a phone, “Share picture + caption” opens your apps directly.
              Instagram, TikTok and Facebook only accept posts made inside
              their own apps, so for those Sabi downloads the picture, copies
              the caption, and opens the app for you to paste.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
