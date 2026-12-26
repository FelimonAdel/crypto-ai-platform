"""Optional Telegram Bot notifier for Exclusive Advisor alerts (env-configured, zero overhead when unset)."""
from __future__ import annotations

import html
import logging
import os

import httpx

log = logging.getLogger("notifier")


def telegram_config() -> tuple[str | None, str | None]:
    token = os.getenv("TELEGRAM_BOT_TOKEN", "").strip() or None
    chat_id = os.getenv("TELEGRAM_CHAT_ID", "").strip() or None
    return token, chat_id


def is_telegram_configured() -> bool:
    token, chat_id = telegram_config()
    return bool(token and chat_id)


def format_advisor_message(decision: dict) -> str:
    action = decision.get("action")
    headline = html.escape(str(decision.get("headline") or ""))
    instruction = html.escape(str(decision.get("instruction") or ""))
    reasons = [html.escape(str(r)) for r in (decision.get("reasons") or [])]
    sym = html.escape(str(decision.get("base") or decision.get("symbol") or ""))
    plan = decision.get("plan") or {}

    icon = "🟢" if action == "BUY" else "🔴" if action == "SELL" else "🟡"
    lines = [f"{icon} <b>المستشار الحصري — قرار جديد لايف</b>", f"<b>{headline}</b>"]
    if instruction:
        lines.append(instruction)
    if action == "BUY" and plan:
        lines.append(
            f"• العملة: <code>{sym}/USDT</code>\n"
            f"• الدخول: <code>{plan.get('entry')}</code>\n"
            f"• وقف الخسارة: <code>{plan.get('stop_loss')}</code>\n"
            f"• الهدف 1: <code>{plan.get('take_profit_1')}</code>\n"
            f"• الهدف 2: <code>{plan.get('take_profit_2')}</code>"
        )
    elif action == "SELL" and plan:
        lines.append(
            f"• العملة: <code>{sym}/USDT</code>\n"
            f"• منطقة الخروج: <code>{plan.get('exit')}</code>\n"
            f"• أقرب دعم: <code>{plan.get('next_support')}</code>"
        )
    if reasons:
        lines.append("\n<b>الأسباب:</b>\n" + "\n".join(f"- {r}" for r in reasons[:4]))
    lines.append("\n⚠️ تنبيه: إشارة تحليلية فقط — التزم بوقف الخسارة.")
    return "\n".join(lines)


async def send_telegram_text(text: str) -> tuple[bool, str]:
    token, chat_id = telegram_config()
    if not token or not chat_id:
        return False, "لم يتم ضبط TELEGRAM_BOT_TOKEN أو TELEGRAM_CHAT_ID بعد"
    url = f"https://api.telegram.org/bot{token}/sendMessage"
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            r = await client.post(url, json={"chat_id": chat_id, "text": text, "parse_mode": "HTML"})
            if r.status_code == 200:
                return True, "تم الإرسال إلى Telegram بنجاح"
            log.warning("telegram error %s: %s", r.status_code, r.text[:200])
            return False, f"خطأ من Telegram (HTTP {r.status_code})"
    except Exception as e:  # noqa: BLE001
        safe_err = str(e).replace(token, "***REDACTED***")
        log.warning("telegram send failed: %s", safe_err)
        return False, safe_err


async def notify_advisor_change(decision: dict) -> bool:
    if not is_telegram_configured():
        return False
    ok, _ = await send_telegram_text(format_advisor_message(decision))
    return ok


def format_btc_shock_message(btc_change_1h_pct: float, btc_price: float | None = None) -> str:
    price_line = f"\n• سعر BTC الحالي: <code>{btc_price:,.0f}</code>" if btc_price else ""
    return (
        "🚨 <b>حارس صدمات البيتكوين — حماية رأس المال</b>\n"
        f"البيتكوين هبط فجأة بنسبة <b>{btc_change_1h_pct:+.2f}%</b> خلال ساعة واحدة.{price_line}\n\n"
        "• <b>القرار الأمثل دلوقتي:</b> أوقف أي شراء جديد فوراً، وفكّر تحفظ السيولة في <b>USDT</b> لحد ما السوق يهدأ.\n"
        "• تم تفعيل قفل الأمان مؤقتاً لمنع إشارات BUY الوهمية."
    )


def format_radar_message(decision: dict, or_sol: dict, *, signal_id: str = "", decision_version: int = 1, snapshot_id: str = "", supersedes_id: str = "", expires_at: str = "") -> str:
    sym = html.escape(str(decision.get("base") or decision.get("symbol") or ""))
    grade = html.escape(str(or_sol.get("grade") or "A"))
    conv = or_sol.get("signal_quality_score") if or_sol.get("signal_quality_score") is not None else or_sol.get("conviction_pct")
    agree = or_sol.get("agree_count")
    total = or_sol.get("total_sources")
    plan = decision.get("plan") or {}
    icon = "🏆" if grade == "S+" else "⭐"
    conv_txt = f"{conv:.0f}/100" if isinstance(conv, (int, float)) else "—"
    agree_txt = f" ({int(agree)}/{int(total)} مصادر متفقة)" if agree and total else ""
    meta_lines = []
    if signal_id:
        meta_lines.append(f"• المعرّف: <code>{html.escape(signal_id)}</code> (v{int(decision_version)})")
    if snapshot_id:
        meta_lines.append(f"• اللقطة: <code>{html.escape(snapshot_id)}</code>")
    if supersedes_id:
        meta_lines.append(f"• ⛔ يلغي التوصية السابقة: <code>{html.escape(supersedes_id)}</code>")
    if expires_at:
        meta_lines.append(f"• صالح حتى: <code>{html.escape(expires_at)}</code>")
    meta_block = ("\n".join(meta_lines) + "\n") if meta_lines else ""
    return (
        f"{icon} <b>رادار OR v4 — فرصة عالية الجودة [{grade}]</b>\n"
        f"{meta_block}"
        f"• العملة: <code>{sym}/USDT</code>\n"
        f"• القرار: <b>اشتري</b> • جودة الإشارة: <b>{conv_txt}</b>{agree_txt}\n"
        f"• الدخول: <code>{html.escape(str(plan.get('entry')))}</code>\n"
        f"• وقف الخسارة: <code>{html.escape(str(plan.get('stop_loss')))}</code>\n"
        f"• الهدف 1: <code>{html.escape(str(plan.get('take_profit_1')))}</code>\n"
        f"• الهدف 2: <code>{html.escape(str(plan.get('take_profit_2')))}</code>\n\n"
        "⚠️ إشارة تحليلية فقط — جودة الإشارة ≠ احتمال النجاح المؤكد. التزم بوقف الخسارة."
    )


def format_heartbeat_message(
    *,
    action_ar: str,
    regime_label: str,
    btc_price: float | None,
    btc_change_1h_pct: float | None,
    live_combined_pct: float | None,
    screened_coins: int,
    open_calls: int,
    signal_id: str = "",
    decision_version: int = 1,
    snapshot_id: str = "",
    cairo_time_str: str = "",
    drift_alert: bool = False,
) -> str:
    btc_txt = f"${btc_price:,.0f}" if isinstance(btc_price, (int, float)) else "—"
    chg_txt = f"{btc_change_1h_pct:+.2f}%" if isinstance(btc_change_1h_pct, (int, float)) else "—"
    acc_txt = f"{live_combined_pct:.1f}%" if isinstance(live_combined_pct, (int, float)) else "—"
    drift_line = "\n• ⚠️ تنبيه: انجراف في نموذج AI — صفقات الشراء مقفولة مؤقتاً." if drift_alert else ""
    meta_lines = []
    if signal_id:
        meta_lines.append(f"• المعرّف: <code>{html.escape(signal_id)}</code> (v{int(decision_version)})")
    if snapshot_id:
        meta_lines.append(f"• اللقطة: <code>{html.escape(snapshot_id)}</code>")
    if cairo_time_str:
        meta_lines.append(f"• الوقت (القاهرة): <code>{html.escape(cairo_time_str)}</code>")
    meta_block = ("\n".join(meta_lines) + "\n") if meta_lines else ""
    return (
        "💓 <b>تقرير نبض المراقبة — FELO CRYPTO</b>\n"
        f"{meta_block}"
        f"• القرار الحالي: <b>{html.escape(action_ar)}</b>\n"
        f"• حالة السوق: {html.escape(regime_label)}\n"
        f"• BTC: <code>{btc_txt}</code> ({html.escape(chg_txt)} / ساعة)\n"
        f"• أزواج مفحوصة: <b>{int(screened_coins)}</b> • صفقات مفتوحة بالسجل: <b>{int(open_calls)}</b>\n"
        f"• دقة AI الحية المدمجة: <b>{html.escape(acc_txt)}</b>{drift_line}\n\n"
        "🛡️ البوت والمراقبة شغالين طبيعي — عدم إصدار BUY الآن لحماية رأس المال."
    )


def evaluate_station_alert(
    snapshot: dict,
    *,
    btc_price: float | None = None,
    btc_change_24h: float | None = None,
) -> tuple[dict | None, list[str]]:
    """Inspect a station.py snapshot for validated 24h Spot opportunities or active market risk triggers."""
    now = int(snapshot.get("generated") or 0)
    sources = snapshot.get("sources") or {}
    news = snapshot.get("news") or []
    forecasts = snapshot.get("forecasts") or []

    risk_reasons: list[str] = []
    if isinstance(btc_change_24h, (int, float)) and btc_change_24h <= -6.0:
        risk_reasons.append(f"هبوط حاد في BTC خلال 24 ساعة ({btc_change_24h:+.2f}%)")

    mood = sources.get("Alternative.me") or {}
    if mood.get("time") and now - int(mood["time"]) < 129600:
        val = mood.get("value")
        if isinstance(val, (int, float)) and val < 10:
            risk_reasons.append(f"مؤشر الخوف والطمع وصل خوف شديد ({val}/100)")

    supply = sources.get("DefiLlama") or {}
    if supply.get("time") and now - int(supply["time"]) < 172800:
        val = supply.get("value")
        if isinstance(val, (int, float)) and val < -3.0:
            risk_reasons.append(f"تراجع معروض العملات المستقرة 7 أيام ({val:+.2f}%)")

    risk_news = [
        n for n in news
        if n.get("risk") and n.get("time") and 0 <= now - int(n["time"]) < 7200
    ]
    if risk_news:
        src_names = sorted({str(n.get("source") or "أخبار") for n in risk_news})
        risk_reasons.append("تنبيه خبر مخاطر حديث من: " + "، ".join(src_names))

    # Match station/engine.ts 24h candidate bar (never suggest unqualified research forecasts)
    candidates = []
    for f in forecasts:
        if f.get("horizon") != 1440 or not f.get("qualified") or f.get("drift"):
            continue
        feats = f.get("features") or {}
        p_up = float(f.get("p") or 0.0)
        est = float(f.get("estimate") or 0.0)
        trend = float(feats.get("trend") or 0.0)
        atr_pct = float(feats.get("atr_pct") or 0.0)
        rsi = float(feats.get("rsi") or 50.0)
        if p_up >= 0.58 and est > 0.006 and trend > 0 and 0 < atr_pct < 0.035 and rsi <= 75:
            candidates.append(f)

    candidates.sort(key=lambda x: (float(x.get("estimate") or 0.0), float(x.get("p") or 0.0)), reverse=True)
    top_candidate = candidates[0] if candidates and not risk_reasons else None
    return top_candidate, risk_reasons


def format_station_message(
    snapshot: dict,
    *,
    kind: str,
    top_candidate: dict | None = None,
    risk_reasons: list[str] | None = None,
    btc_price: float | None = None,
    btc_change_24h: float | None = None,
    cairo_time_str: str = "",
) -> str:
    models = snapshot.get("models") or []
    daily = next((m for m in models if m.get("horizon") == 1440), None)
    memory = snapshot.get("memory") or {}
    mem_stats = memory.get("stats") or {}
    sources = snapshot.get("sources") or {}

    btc_txt = f"${btc_price:,.2f}" if isinstance(btc_price, (int, float)) and btc_price > 0 else "—"
    chg_txt = f"{btc_change_24h:+.2f}%" if isinstance(btc_change_24h, (int, float)) else "—"
    fng_val = (sources.get("Alternative.me") or {}).get("value")
    fng_txt = f"{fng_val}/100" if isinstance(fng_val, (int, float)) else "—"
    defi_val = (sources.get("DefiLlama") or {}).get("value")
    defi_txt = f"{defi_val:+.2f}%" if isinstance(defi_val, (int, float)) else "—"

    recorded = int(memory.get("total") or 0)
    settled = int(mem_stats.get("n") or 0)
    correct = int(mem_stats.get("correct") or 0)
    acc = mem_stats.get("accuracy")
    acc_txt = f"{float(acc) * 100:.1f}%" if isinstance(acc, (int, float)) else "—"

    if daily:
        d_ver = daily.get("version")
        d_val = daily.get("validation") or {}
        d_brier = d_val.get("brier")
        d_ece = d_val.get("ece")
        d_status = (
            "تراجع أداء (Drift)"
            if daily.get("drift")
            else "اجتاز التحقق ✅"
            if daily.get("qualified")
            else "بحث فقط (مقفل للشراء) 🛡️"
        )
        brier_txt = f"{float(d_brier):.4f}" if isinstance(d_brier, (int, float)) else "—"
        ece_txt = f"{float(d_ece) * 100:.1f}%" if isinstance(d_ece, (int, float)) else "—"
        daily_line = f"v{d_ver} • {d_status} (Brier {brier_txt} | ECE {ece_txt})"
    else:
        daily_line = "غير متاح حالياً"

    time_line = f"• الوقت (القاهرة): <code>{html.escape(cairo_time_str)}</code>\n" if cairo_time_str else ""
    url_line = "🔗 <a href=\"https://felimonadel.github.io/crypto-ai-platform/\">افتح منصة FELO CRYPTO</a>"

    if kind == "risk":
        reasons_txt = "\n".join(f"- {html.escape(r)}" for r in (risk_reasons or []))
        return (
            "🚨 <b>تنبيه مخاطر السوق — FELO CRYPTO</b>\n"
            f"{time_line}"
            f"• BTC: <code>{btc_txt}</code> ({html.escape(chg_txt)} / 24س)\n"
            f"• الخوف والطمع: <b>{html.escape(fng_txt)}</b> • سيولة المستقرة 7ي: <b>{html.escape(defi_txt)}</b>\n\n"
            f"<b>أسباب التحذير:</b>\n{reasons_txt}\n\n"
            "🛡️ <b>القرار الوقائي:</b> تجنّب فتح صفقات شراء جديدة الآن وراجع حدود المخاطرة في محفظتك.\n"
            f"{url_line}"
        )

    if kind == "opportunity" and top_candidate:
        sym = html.escape(str(top_candidate.get("symbol") or ""))
        px = float(top_candidate.get("price") or 0.0)
        p_up = float(top_candidate.get("p") or 0.0) * 100
        est = float(top_candidate.get("estimate") or 0.0) * 100
        lo = float(top_candidate.get("lo") or 0.0) * 100
        hi = float(top_candidate.get("hi") or 0.0) * 100
        cid = html.escape(str(top_candidate.get("id") or ""))
        ver = top_candidate.get("version")
        return (
            "🟢 <b>فرصة بحثية مؤهلة (24 ساعة) — FELO CRYPTO</b>\n"
            f"{time_line}"
            f"• الزوج: <code>{sym}</code> (سعر المرجع: <code>{px:,.6g}</code>)\n"
            f"• احتمال الصعود المعاير: <b>{p_up:.1f}%</b> • العائد المتوقع 24س: <b>{est:+.2f}%</b>\n"
            f"• النطاق المتوقع: <code>{lo:+.2f}%</code> إلى <code>{hi:+.2f}%</code>\n"
            f"• المعرّف: <code>{cid}</code> (v{ver})\n"
            f"• BTC: <code>{btc_txt}</code> ({html.escape(chg_txt)} / 24س)\n\n"
            "⚠️ افتح المنصة للتحقق من ملاءمة الصفقة لمحفظتك ودفتر الأوامر قبل أي تنفيذ يدوي على Binance Spot.\n"
            f"{url_line}"
        )

    # Default: periodic 2-hour heartbeat
    return (
        "💓 <b>تقرير نبض المراقبة — FELO CRYPTO</b>\n"
        f"{time_line}"
        f"• BTC: <code>{btc_txt}</code> ({html.escape(chg_txt)} / 24س)\n"
        f"• موديل 24 ساعة: <b>{html.escape(daily_line)}</b>\n"
        f"• الخوف والطمع: <b>{html.escape(fng_txt)}</b> • المستقرة 7ي: <b>{html.escape(defi_txt)}</b>\n"
        f"• ذاكرة التوقعات: مسجّل <b>{recorded}</b> • اتقيّم <b>{settled}</b> (صح <b>{correct}</b> | دقة الاتجاه <b>{html.escape(acc_txt)}</b>)\n\n"
        "🛡️ البوت والمراقبة شغالين طبيعي على مدار الساعة — عدم إصدار BUY الآن لحماية رأس المال.\n"
        f"{url_line}"
    )


async def dispatch_station_telegram(
    snapshot: dict,
    *,
    state_path,
    btc_price: float | None = None,
    btc_change_24h: float | None = None,
    send_fn=None,
) -> dict:
    """Send deduplicated opportunity/risk alerts or 2-hour heartbeat for station.py."""
    import json
    import time
    from datetime import datetime, timedelta, timezone
    from pathlib import Path

    if not is_telegram_configured() and send_fn is None:
        return {"configured": False, "sent": False, "kind": "disabled", "sent_at": None}

    now = int(snapshot.get("generated") or time.time())
    heartbeat_sec = max(1800, int(os.getenv("TELEGRAM_HEARTBEAT_SEC", "7200")))
    sp = Path(state_path)
    state: dict = {}
    if sp.is_file():
        try:
            state = json.loads(sp.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            state = {}

    last_sent_at = int(state.get("last_sent_at") or 0)
    last_key = str(state.get("last_key") or "")

    top_cand, risk_reasons = evaluate_station_alert(
        snapshot, btc_price=btc_price, btc_change_24h=btc_change_24h
    )

    kind = "skipped"
    event_key = ""
    if risk_reasons:
        event_key = "risk:" + "|".join(risk_reasons)
        if event_key != last_key or (now - last_sent_at) >= heartbeat_sec:
            kind = "risk"
    elif top_cand:
        event_key = "opp:" + str(top_cand.get("id") or "")
        if event_key != last_key:
            kind = "opportunity"
    elif (now - last_sent_at) >= heartbeat_sec:
        kind = "heartbeat"
        event_key = f"hb:{now // heartbeat_sec}"

    if kind == "skipped":
        return {
            "configured": True,
            "sent": False,
            "kind": "skipped",
            "sent_at": last_sent_at or None,
        }

    cairo_tz = timezone(timedelta(hours=2))
    cairo_str = datetime.fromtimestamp(now, tz=cairo_tz).strftime("%Y-%m-%d %H:%M EET")
    msg = format_station_message(
        snapshot,
        kind=kind,
        top_candidate=top_cand,
        risk_reasons=risk_reasons,
        btc_price=btc_price,
        btc_change_24h=btc_change_24h,
        cairo_time_str=cairo_str,
    )

    sender = send_fn or send_telegram_text
    ok, detail = await sender(msg)
    if ok:
        try:
            sp.parent.mkdir(parents=True, exist_ok=True)
            sp.write_text(
                json.dumps({"last_sent_at": now, "last_kind": kind, "last_key": event_key}),
                encoding="utf-8",
            )
        except OSError:
            log.warning("Could not persist telegram_state.json")
        log.info("station telegram %s sent successfully", kind)
        return {"configured": True, "sent": True, "kind": kind, "sent_at": now}

    log.warning("station telegram %s failed: %s", kind, detail)
    return {
        "configured": True,
        "sent": False,
        "kind": f"error:{kind}",
        "sent_at": last_sent_at or None,
    }

