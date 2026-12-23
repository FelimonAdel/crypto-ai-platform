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
        log.warning("telegram send failed: %s", e)
        return False, str(e)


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
