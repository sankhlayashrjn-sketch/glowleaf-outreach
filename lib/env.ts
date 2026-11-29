export const REQUIRED_ENV = [
  "DATABASE_URL", "GEMINI_API_KEY", "GEMINI_MODEL", "RESEND_API_KEY", "RESEND_FROM",
  "RESEND_INBOUND_ADDRESS", "REDIRECT_ALL_EMAIL_TO", "RESEND_WEBHOOK_SECRET",
] as const;

export function missingEnv(): string[] {
  return REQUIRED_ENV.filter((k) => !process.env[k]);
}

export const reminderAfterMin = () => Number(process.env.REMINDER_AFTER_MIN) || 30;
export const noResponseAfterMin = () => Number(process.env.NO_RESPONSE_AFTER_MIN) || 60;
