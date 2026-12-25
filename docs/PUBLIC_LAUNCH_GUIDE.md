# Opening Recordar to Everyone on WhatsApp (Public Launch Guide)

Right now, Recordar uses Meta's **free Test Number** (`+1 555-662-2612`) in **Development Mode**, which Meta strictly limits to **5 manually verified recipient numbers**.

Recordar's backend **already supports unlimited users** with zero code changes — every new WhatsApp sender automatically gets their own isolated account, reminders, notes, and preferences in Supabase (`WHATSAPP_ALLOWED_SENDERS` is empty).

To let **anyone** message Recordar and start using it instantly, complete these **5 Meta steps**:

## 1. Attach Your Own Phone Number (Not the Test Number)
- Go to **Meta Developer Dashboard → Recordar → WhatsApp → Step 2. Production setup**.
- Click **Add phone number**.
- Use a phone number that is **not currently registered on WhatsApp or WhatsApp Business** (or delete the WhatsApp account on that SIM first).
- Complete Meta's SMS/voice OTP verification.
- Update **`WHATSAPP_PHONE_NUMBER_ID`** in `.env` and **Railway `recordar-api` Variables** to the new number's Phone Number ID.

## 2. Add a Payment Method in Meta Business Suite
- Meta allows **unlimited incoming user-initiated conversations** and **free-form replies within the 24-hour customer service window** (1,000+ free service conversations per month depending on current Meta tier).
- For **utility templates sent outside 24 hours**, Meta requires a valid payment method on your WhatsApp Business Account (**Meta Business Suite → Billing & Payments**).

## 3. Add Required Legal Links & Switch App Mode to **Live**
- Go to **Meta Developer Dashboard → Recordar → App settings → Basic**:
  - Add a public **Privacy Policy URL** (e.g. a simple hosted page explaining what reminders/notes you store and how users can delete/export their data).
  - Add an **App Icon** (use `assets/recordar-profile.jpg`).
  - Select an **App Category** (e.g. *Productivity* / *Utilities*).
- Toggle **App Mode** at the top from **`Development` → `Live`**.

## 4. Complete Meta Business Verification *(if prompted for higher limits)*
- Go to **WhatsApp → Step 3. Business verification** (or **Meta Business Suite → Security Centre**).
- Uploading basic business/entity documents raises daily unique-recipient messaging limits from the starter tier (250/day) to 1K → 10K → 100K → Unlimited.

## 5. Wait for Utility Template Approval
- Both `recordar_reminder_alert` and `recordar_daily_summary` have already been submitted to Meta (`PENDING`).
- Once Meta marks them **`APPROVED`** (check in Meta WhatsApp Manager or via Graph API), sync them in Supabase:
  ```bash
  curl -X POST https://recordar-api-production.up.railway.app/api/admin/templates \
    -H "Content-Type: application/json" \
    -H "x-admin-key: $ADMIN_API_KEY" \
    -d '{"name":"recordar_reminder_alert","language":"en_US","category":"UTILITY","approvalStatus":"APPROVED"}'
  ```
- Also note: Meta lets you add your new number's `WHATSAPP_ACCESS_TOKEN` from an **Admin System User** once your Business Portfolio passes 7 days old.

## Verify Public Access
Once steps 1–3 are done, **any** WhatsApp user can message your new number (or click a `https://wa.me/<your-number>?text=Hi` link) and use Recordar immediately with no manual allowlisting!
