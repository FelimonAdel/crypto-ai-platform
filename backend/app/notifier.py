"""Optional Telegram Bot notifier for Exclusive Advisor alerts (env-configured, zero overhead when unset)."""
from __future__ import annotations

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
    headline = decision.get("headline") or ""
    instruction = decision.get("instruction") or ""
    reasons = decision.get("reasons") or []
    sym = decision.get("base") or decision.get("symbol") or ""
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
