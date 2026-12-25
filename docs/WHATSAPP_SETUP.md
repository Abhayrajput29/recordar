# Meta WhatsApp Business Cloud API Setup

Recordar uses **only** the official Meta WhatsApp Business Platform.

## 1. Create App & Add WhatsApp Product

1. Go to Meta for Developers → Create App → Business.
2. Add the **WhatsApp** product.
3. Copy your **Phone Number ID** → `WHATSAPP_PHONE_NUMBER_ID`.
4. Copy your **App Secret** (Settings → Basic) → `WHATSAPP_APP_SECRET`.
5. Create a **Permanent System User Access Token** with `whatsapp_business_messaging` and `whatsapp_business_management` permissions → `WHATSAPP_ACCESS_TOKEN`.

## 2. Configure Webhook

1. Set a random string as `WHATSAPP_VERIFY_TOKEN` in `.env`.
2. Expose your HTTPS endpoint (e.g. Railway URL or ngrok in dev):
   `https://<your-domain>/webhooks/whatsapp`
3. In Meta Dashboard → WhatsApp → Configuration:
   - Enter Callback URL and Verify Token.
   - Subscribe to the `messages` webhook field.

## 3. Create & Approve Utility Templates

Outside the **24-hour customer service window**, Meta requires approved Utility templates with user opt-in.

Recommended reminder template (`recordar_reminder_alert`):
- Category: `UTILITY`
- Language: `en_US`
- Body: `Reminder: {{1}}\nScheduled for: {{2}}`

Recommended daily/weekly summary template (`recordar_daily_summary`):
- Category: `UTILITY`
- Language: `en_US`
- Body: `Your Recordar summary:\n{{1}}`

Once Meta approves a template, register its approval status via the admin endpoint:

```bash
curl -X POST https://<your-domain>/api/admin/templates \
  -H "Content-Type: application/json" \
  -H "x-admin-key: $ADMIN_API_KEY" \
  -d '{
    "name": "recordar_reminder_alert",
    "language": "en_US",
    "category": "UTILITY",
    "approvalStatus": "APPROVED",
    "bodyPreview": "Reminder: {{1}}\nScheduled for: {{2}}"
  }'
```
