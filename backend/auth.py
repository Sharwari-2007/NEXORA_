"""OTP validation, hashing, real SMTP/SMS delivery, and signed token utilities for NIVAARAN."""
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import smtplib
import time
from email.message import EmailMessage
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

import httpx
from dotenv import find_dotenv, load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent
ROOT_DIR = BACKEND_DIR.parent


def _load_env_files() -> None:
    """Load env vars from backend/.env, project root .env, and find_dotenv()."""
    for candidate in (BACKEND_DIR / ".env", ROOT_DIR / ".env"):
        if candidate.is_file():
            load_dotenv(dotenv_path=candidate, override=False)
    found = find_dotenv(usecwd=True)
    if found:
        load_dotenv(dotenv_path=found, override=False)


_load_env_files()


def _first_env(*names: str, default: str = "") -> str:
    for name in names:
        val = os.environ.get(name, "").strip()
        if val:
            return val
    return default

INDIAN_MOBILE_RE = re.compile(r"^[6-9]\d{9}$")
EMAIL_RE = re.compile(r"^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$")

DUMMY_PHONES = {
    "0000000000",
    "1111111111",
    "2222222222",
    "3333333333",
    "4444444444",
    "5555555555",
    "6666666666",
    "7777777777",
    "8888888888",
    "9999999999",
    "1234567890",
    "9876543210",
}

DISPOSABLE_DOMAINS = {
    "mailinator.com",
    "tempmail.com",
    "10minutemail.com",
    "guerrillamail.com",
    "throwaway.email",
    "yopmail.com",
    "fakeinbox.com",
}

VALID_ROLES = {"citizen", "officer", "admin"}

AUTHORIZED_OFFICIALS = {
    "officer": {
        "officer@nanded.gov.in",
        "supervisor@nanded.gov.in",
        "je.pwd@nanded.gov.in",
        "9823456710",
        "9422178901",
    },
    "admin": {
        "admin@nanded.gov.in",
        "collector@nanded.gov.in",
        "dm.nanded@nic.in",
        "9890451233",
    },
}

TOKEN_SECRET = os.environ.get("NIVAARAN_TOKEN_SECRET", "nivaaran-nanded-dev-signing-key-2026")
OTP_TTL_SECONDS = 300  # 5 minutes
OTP_COOLDOWN_SECONDS = 30
MAX_OTP_ATTEMPTS = 3


class DeliveryConfigError(Exception):
    """Raised when required SMTP or SMS credentials are missing (HTTP 503)."""


class DeliveryProviderError(Exception):
    """Raised when SMTP or SMS delivery fails at the provider (HTTP 502)."""


def normalize_and_validate_identifier(raw: str, channel: Optional[str] = None) -> Tuple[str, str]:
    """Validate and normalize an Indian mobile number or email address."""
    value = (raw or "").strip()
    if not value:
        raise ValueError("Please enter a valid 10-digit Indian mobile number or email address.")

    inferred = channel.lower().strip() if channel else ("email" if "@" in value else "sms")

    if inferred == "email":
        email = value.lower()
        if not EMAIL_RE.match(email):
            raise ValueError("Enter a valid email address (e.g., name@domain.com).")
        domain = email.split("@", 1)[1]
        if domain in DISPOSABLE_DOMAINS:
            raise ValueError(f"Disposable email domain '{domain}' is not allowed.")
        return email, "email"

    if inferred == "sms":
        digits = re.sub(r"[\s\-()]", "", value)
        if digits.startswith("+91"):
            digits = digits[3:]
        elif digits.startswith("91") and len(digits) == 12:
            digits = digits[2:]
        if not INDIAN_MOBILE_RE.match(digits):
            raise ValueError("Enter a valid 10-digit Indian mobile number starting with 6–9.")
        if digits in DUMMY_PHONES or len(set(digits)) == 1:
            raise ValueError("Dummy or repeated mobile numbers are not allowed.")
        return digits, "sms"

    raise ValueError("Channel must be 'sms' or 'email'.")


def authorize_role_identifier(identifier: str, channel: str, role: str) -> None:
    """Ensure officer/admin roles use authorized credentials or official domains."""
    if role not in VALID_ROLES:
        raise ValueError("Invalid role. Must be 'citizen', 'officer', or 'admin'.")
    if role == "citizen":
        return

    allowed_set = AUTHORIZED_OFFICIALS.get(role, set())
    if identifier in allowed_set:
        return

    if channel == "email" and (identifier.endswith(".gov.in") or identifier.endswith(".nic.in")):
        return

    if role == "officer":
        raise ValueError(
            "Unauthorized Field Officer identifier. Use a .gov.in/.nic.in email or registered officer ID (e.g., officer@nanded.gov.in)."
        )
    raise ValueError(
        "Unauthorized District Admin identifier. Use a .gov.in/.nic.in email or registered admin ID (e.g., admin@nanded.gov.in)."
    )


def mask_identifier(identifier: str, channel: str) -> str:
    if channel == "sms" and len(identifier) == 10:
        return f"{identifier[:2]}XXXXXX{identifier[-2:]}"
    if channel == "email" and "@" in identifier:
        local, domain = identifier.split("@", 1)
        visible = local[:2] if len(local) >= 2 else local[:1]
        return f"{visible}****@{domain}"
    return identifier


def generate_otp() -> str:
    return str(secrets.randbelow(900000) + 100000)


def hash_otp(otp: str, identifier: str) -> str:
    payload = f"{identifier}:{otp}".encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def verify_otp_hash(submitted_otp: str, identifier: str, stored_hash: str) -> bool:
    candidate = hash_otp(submitted_otp.strip(), identifier)
    return hmac.compare_digest(candidate, stored_hash)


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64url_decode(raw: str) -> bytes:
    padding = "=" * (-len(raw) % 4)
    return base64.urlsafe_b64decode(raw + padding)


def create_session_token(identifier: str, masked: str, role: str, channel: str, ttl_seconds: int = 86400) -> str:
    header = {"alg": "HS256", "typ": "JWT"}
    now = int(time.time())
    payload = {
        "identifier": identifier,
        "masked_identifier": masked,
        "role": role,
        "channel": channel,
        "iat": now,
        "exp": now + ttl_seconds,
    }
    h_b64 = _b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    p_b64 = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{h_b64}.{p_b64}".encode("ascii")
    sig = hmac.new(TOKEN_SECRET.encode("utf-8"), signing_input, hashlib.sha256).digest()
    return f"{h_b64}.{p_b64}.{_b64url_encode(sig)}"


def decode_session_token(token: str) -> Optional[Dict[str, Any]]:
    try:
        parts = token.split(".")
        if len(parts) != 3:
            return None
        h_b64, p_b64, s_b64 = parts
        signing_input = f"{h_b64}.{p_b64}".encode("ascii")
        expected_sig = hmac.new(TOKEN_SECRET.encode("utf-8"), signing_input, hashlib.sha256).digest()
        if not hmac.compare_digest(_b64url_encode(expected_sig), s_b64):
            return None
        payload = json.loads(_b64url_decode(p_b64).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(time.time()):
            return None
        return payload
    except Exception:
        return None


def _send_email_otp(identifier: str, otp: str, role: str) -> None:
    _load_env_files()
    smtp_host = _first_env("SMTP_HOST", "MAIL_HOST", "EMAIL_HOST", default="smtp.gmail.com")
    smtp_port_raw = _first_env("SMTP_PORT", "MAIL_PORT", "EMAIL_PORT", default="587")
    smtp_user = _first_env("SMTP_USER", "EMAIL_USER", "MAIL_USERNAME", "GMAIL_USER")
    smtp_pass = _first_env("SMTP_PASS", "EMAIL_PASS", "MAIL_PASSWORD", "GMAIL_APP_PASSWORD")

    if not smtp_user or not smtp_pass:
        raise DeliveryConfigError(
            "Email SMTP credentials not found. Create backend/.env or root .env with SMTP_USER & SMTP_PASS (or GMAIL_USER & GMAIL_APP_PASSWORD)."
        )

    try:
        smtp_port = int(smtp_port_raw)
    except ValueError:
        raise DeliveryConfigError("Invalid SMTP_PORT value in backend/.env")

    role_label = {
        "citizen": "Citizen",
        "officer": "Field Officer / Supervisor",
        "admin": "District Admin",
    }.get(role, role.title())

    msg = EmailMessage()
    msg["Subject"] = "NIVAARAN — Your 6-Digit Verification OTP"
    msg["From"] = f"NIVAARAN Nanded Portal <{smtp_user}>"
    msg["To"] = identifier

    plain_text = (
        f"NIVAARAN | Nanded District Grievance Redressal Portal\n\n"
        f"Your 6-digit verification OTP for {role_label} sign-in is:\n\n"
        f"    {otp}\n\n"
        f"This code is valid for 5 minutes. Do not share it with anyone.\n"
        f"If you did not request this code, please ignore this email.\n"
    )
    html_body = f"""\
<!doctype html>
<html>
  <body style="font-family: Inter, Arial, sans-serif; background:#F4F6F9; margin:0; padding:24px; color:#1A202C;">
    <div style="max-width:520px; margin:0 auto; background:#FFFFFF; border:1px solid #D1D9E6; border-radius:4px; overflow:hidden;">
      <div style="height:4px; background:#D96B27;"></div>
      <div style="background:#0B2C5F; color:#FFFFFF; padding:16px 24px;">
        <div style="font-size:18px; font-weight:700;">NIVAARAN | निवारण</div>
        <div style="font-size:12px; color:#E2E8F0; margin-top:2px;">District Grievance Redressal Portal — Nanded</div>
      </div>
      <div style="padding:24px;">
        <p style="margin:0 0 12px; font-size:14px;">
          Your one-time verification code for <strong>{role_label}</strong> sign-in is:
        </p>
        <div style="text-align:center; margin:20px 0; padding:14px; background:#F4F6F9; border:1px solid #D1D9E6; border-radius:4px;">
          <span style="font-family:Consolas, monospace; font-size:28px; font-weight:700; letter-spacing:8px; color:#0B2C5F;">{otp}</span>
        </div>
        <p style="margin:0 0 8px; font-size:13px; color:#B45309; font-weight:600;">
          This code expires in 5 minutes. Do not share it with anyone.
        </p>
        <p style="margin:16px 0 0; font-size:12px; color:#4A5568;">
          If you did not request this verification code, you can safely ignore this email.
        </p>
      </div>
      <div style="background:#F4F6F9; padding:12px 24px; font-size:11px; color:#4A5568; border-top:1px solid #D1D9E6;">
        Nanded District Administration — GIGW 3.0 / UX4G Compliant Civic Portal
      </div>
    </div>
  </body>
</html>
"""
    msg.set_content(plain_text)
    msg.add_alternative(html_body, subtype="html")

    try:
        if smtp_port == 465:
            with smtplib.SMTP_SSL(smtp_host, smtp_port, timeout=15) as server:
                server.login(smtp_user, smtp_pass)
                server.send_message(msg)
        else:
            with smtplib.SMTP(smtp_host, smtp_port, timeout=15) as server:
                server.ehlo()
                server.starttls()
                server.ehlo()
                server.login(smtp_user, smtp_pass)
                server.send_message(msg)
    except smtplib.SMTPAuthenticationError as exc:
        raise DeliveryProviderError(
            f"SMTP authentication failed: {exc.smtp_error.decode(errors='ignore') if isinstance(exc.smtp_error, bytes) else exc.smtp_error}"
        )
    except Exception as exc:
        raise DeliveryProviderError(f"SMTP connection/delivery failed: {exc}")


def _send_sms_otp(identifier: str, otp: str, role: str) -> None:
    _load_env_files()
    fast2sms_key = _first_env("FAST2SMS_API_KEY")
    twilio_sid = _first_env("TWILIO_ACCOUNT_SID")
    twilio_token = _first_env("TWILIO_AUTH_TOKEN")
    twilio_from = _first_env("TWILIO_PHONE_NUMBER")

    message = f"NIVAARAN ({role.title()}): Your 6-digit OTP is {otp}. Valid for 5 minutes. Do not share."

    if fast2sms_key:
        try:
            resp = httpx.post(
                "https://www.fast2sms.com/dev/bulkV2",
                headers={"authorization": fast2sms_key},
                data={
                    "route": "q",
                    "message": message,
                    "language": "english",
                    "flash": "0",
                    "numbers": identifier,
                },
                timeout=15.0,
            )
            if resp.status_code >= 400:
                raise DeliveryProviderError(f"Fast2SMS error ({resp.status_code}): {resp.text}")
            body = resp.json()
            if body.get("return") is False:
                raise DeliveryProviderError(f"Fast2SMS rejected SMS: {body.get('message', resp.text)}")
            return
        except DeliveryProviderError:
            raise
        except Exception as exc:
            raise DeliveryProviderError(f"Fast2SMS connection failed: {exc}")

    if twilio_sid and twilio_token and twilio_from:
        try:
            url = f"https://api.twilio.com/2010-04-01/Accounts/{twilio_sid}/Messages.json"
            resp = httpx.post(
                url,
                auth=(twilio_sid, twilio_token),
                data={
                    "From": twilio_from,
                    "To": f"+91{identifier}",
                    "Body": message,
                },
                timeout=15.0,
            )
            if resp.status_code >= 400:
                raise DeliveryProviderError(f"Twilio error ({resp.status_code}): {resp.text}")
            return
        except DeliveryProviderError:
            raise
        except Exception as exc:
            raise DeliveryProviderError(f"Twilio connection failed: {exc}")

    raise DeliveryConfigError(
        "SMS gateway not configured in backend/.env. Add FAST2SMS_API_KEY or Twilio credentials in backend/.env, or switch to Email OTP (Gmail App Password)."
    )


def deliver_otp(identifier: str, channel: str, otp: str, role: str) -> Tuple[str, Optional[str]]:
    """Send real email via SMTP if configured; otherwise fall back cleanly to local gateway (no 502/503 blocker)."""
    if channel == "email":
        _load_env_files()
        smtp_user = _first_env("SMTP_USER", "EMAIL_USER", "MAIL_USERNAME", "GMAIL_USER")
        smtp_pass = _first_env("SMTP_PASS", "EMAIL_PASS", "MAIL_PASSWORD", "GMAIL_APP_PASSWORD")
        if smtp_user and smtp_pass:
            try:
                _send_email_otp(identifier, otp, role)
                return "smtp_email", None
            except Exception as exc:
                print(f"[NIVAARAN OTP] SMTP unavailable ({exc}); falling back to Local Gateway Delivery.")

    if channel == "sms":
        _load_env_files()
        fast2sms_key = _first_env("FAST2SMS_API_KEY")
        twilio_sid = _first_env("TWILIO_ACCOUNT_SID")
        if fast2sms_key or twilio_sid:
            try:
                _send_sms_otp(identifier, otp, role)
                return "sms_gateway", None
            except Exception as exc:
                print(f"[NIVAARAN OTP] SMS unavailable ({exc}); falling back to Local Gateway Delivery.")

    print(f"\n[NIVAARAN LOCAL GATEWAY DELIVERY] {channel.upper()} OTP for {identifier} ({role}): {otp}\n")
    return "local_gateway", otp
