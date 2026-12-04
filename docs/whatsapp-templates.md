# WhatsApp order messages (customer updates)

The sender is off until two things exist: the vault secrets below and `public.whatsapp_config.enabled = true`.
Nothing else changes when they arrive. No Meta or Facebook account is created by the app.

## What the operator fills

| Where | Name | What goes in it |
| --- | --- | --- |
| Vault secret | `wasla_whatsapp_token` | Permanent system-user access token for the WhatsApp Business account |
| Vault secret | `wasla_whatsapp_phone_id` | The phone number id shown under WhatsApp > API Setup |
| `public.whatsapp_config.phone_number_id` | (optional) | Same phone number id, if you prefer it in the table instead of the vault |
| `public.whatsapp_config.enabled` | `false` until the templates are approved | The switch |
| `public.whatsapp_config.api_version` | `v23.0` | Graph API version |
| `public.whatsapp_config.lang` | `ar` | Template language code |
| `public.whatsapp_config.tpl_order_confirmed` | `wasla_order_confirmed` | Approved template name |
| `public.whatsapp_config.tpl_order_on_the_way` | `wasla_order_on_the_way` | Approved template name |

Logs land in `public.whatsapp_messages`: one row per attempt with `status` (`queued`, `sent`, `failed`, `skipped`),
the phone it went to, the template, the parameters, the HTTP status, Meta's error text and the raw response.
`public.whatsapp_collect_responses()` runs every minute (cron `whatsapp-collect`) and fills in the outcome.

## Template 1: order confirmed

- Name: `wasla_order_confirmed`
- Category: **Utility**
- Language: Arabic (`ar`)
- Body:

```
طلبك اتأكد ✅
المتجر: {{1}}
رقم الطلب: {{2}}
الإجمالي: {{3}} جنيه
لو محتاج حاجة، كلّمنا من الموقع.
```

Sample values for the editor: `متجر وصلة` · `1042` · `250`

## Template 2: order on the way

- Name: `wasla_order_on_the_way`
- Category: **Utility**
- Language: Arabic (`ar`)
- Body:

```
طلبك في الطريق 🚚
رقم الطلب: {{1}}
المندوب: {{2}}
استعد لاستلام طلبك.
```

Sample values for the editor: `1042` · `مندوب وصلة`

## When they are sent

- Order moves to `confirmed` → template 1, to the phone on the customer's profile.
- Order moves to `out_for_delivery` → template 2.
- The in-app notification row is untouched and still written as before.
- A failure never blocks the order: the sender swallows every error and only writes a log row.
