/**
 * ShopNova - PayFast payment provider adapter.
 *
 * Uses the hosted PayFast payment form (iframe/redirect) so raw card data
 * never touches ShopNova servers. Server-to-server ITN (Instant
 * Transaction Notification) callbacks are signature-verified with MD5
 * over the submitted fields in their submitted order + passphrase.
 *
 * SECURITY:
 * - The payment amount passed to PayFast comes ONLY from the authoritative
 *   server value.
 * - The ITN callback is verified server-side; a browser callback is never
 *   trusted.
 */
import "server-only"

import { createHash, timingSafeEqual } from "crypto"

import { payFastFormUrl, useLocalPayFastSimulation } from "./payment-logic"
import type {
  PaymentNotification,
  PaymentOrder,
  PaymentProvider,
  PaymentSession,
} from "./types"

/** Server-side PayFast configuration resolved from the environment. */
export interface PayFastConfig {
  merchantId: string
  merchantKey: string
  passphrase: string
  /** True when the documented sandbox endpoint should be used. */
  testMode: boolean
}

/**
 * Resolves the PayFast configuration from the environment.
 *
 * ROBUSTNESS: every value is trimmed before use. Environment values pasted
 * into a hosting dashboard (e.g. Vercel) frequently carry a trailing
 * newline/CRLF or surrounding spaces. For PayFast that is not cosmetic: an
 * untrimmed `"true\r\n"` does not match `"true"`, so a SANDBOX merchant
 * account would be sent to the PRODUCTION endpoint, where PayFast rejects the
 * transaction with "This merchant account is currently not able to receive
 * payments". Trimming the merchant id/key matters too — PayFast validates
 * that the id is exactly 8 digits.
 */
export function payFastConfigFromEnv(
  env: Record<string, string | undefined> = process.env
): PayFastConfig | null {
  const merchantId = env.PAYFAST_MERCHANT_ID?.trim()
  const merchantKey = env.PAYFAST_MERCHANT_KEY?.trim()
  if (!merchantId || !merchantKey) return null

  // The passphrase is optional in PayFast: an account without one is signed
  // without it, so a missing value must not disable the provider.
  const passphrase = env.PAYFAST_PASSPHRASE?.trim() ?? ""

  return {
    merchantId,
    merchantKey,
    passphrase,
    testMode: (env.PAYFAST_TEST_MODE ?? "").trim().toLowerCase() === "true",
  }
}

export class PayFastProvider implements PaymentProvider {
  readonly id = "payfast"

  isConfigured(): boolean {
    return payFastConfigFromEnv() !== null
  }

  async createSession(input: PaymentOrder): Promise<PaymentSession> {
    const config = payFastConfigFromEnv()
    if (!config) {
      throw new Error("PayFast is not configured on the server.")
    }

    // Build the hosted-form POST fields (no card data).
    // Field order is load-bearing: PayFast hashes the pairs in its documented
    // attribute order (email_address comes before m_payment_id), so the object
    // is built in that order and `signPayFast` must not re-sort it.
    const fields: Record<string, string> = {
      merchant_id: config.merchantId,
      merchant_key: config.merchantKey,
      return_url: input.successUrl,
      cancel_url: input.cancelUrl,
      notify_url: input.notifyUrl,
      email_address: input.customerEmail,
      m_payment_id: input.metadata.intentId,
      amount: (input.amountCents / 100).toFixed(2),
      item_name: `ShopNova Order ${input.orderNumber}`,
    }

    fields.signature = signPayFast(fields, config.passphrase)

    // Local development keeps the built-in simulation page so the demo can
    // complete the PayFast ITN flow without the external sandbox. A deployed
    // build can never use that page (it is gated off in production), so
    // sandbox mode there redirects to the real PayFast SANDBOX endpoint.
    // Live credentials always go to the production endpoint.
    // Pure helper (not a React Hook), called inside this provider method.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const useLocalSimulation = useLocalPayFastSimulation(
      process.env.NODE_ENV,
      config.testMode
    )

    const redirectUrl = useLocalSimulation
      ? `/checkout/test-pay?intentId=${input.metadata.intentId}`
      : `${payFastFormUrl(config.testMode)}?${new URLSearchParams(fields).toString()}`

    return {
      provider: this.id,
      redirectUrl,
      providerReference: `pf-${input.metadata.intentId}`,
    }
  }

  async handleWebhook(
    body: string,
    _headers: Record<string, string>,
    query: Record<string, string>
  ): Promise<PaymentNotification | null> {
    const config = payFastConfigFromEnv()
    if (!config) {
      throw new Error("PayFast is not configured on the server.")
    }

    // The ITN posts form-encoded fields as the body AND as query params.
    const params = new URLSearchParams(body)
    const fields: Record<string, string> = {}
    for (const [key, value] of params.entries()) {
      fields[key] = value
    }

    const signature = fields.signature
    if (!signature) {
      throw new Error("Missing PayFast signature.")
    }
    const expected = signPayFastNotification(params, config.passphrase)
    if (!safeEqual(signature, expected)) {
      throw new Error("Invalid PayFast signature.")
    }

    const paymentStatus = query["payment_status"] ?? fields.payment_status
    const success = paymentStatus === "COMPLETE"

    const pfPaymentId = query["pf_payment_id"] ?? fields.pf_payment_id
    const amount = Number(query["amount_gross"] ?? fields.amount_gross ?? fields.amount ?? "0")
    const currency = (query["currency"] ?? fields.currency ?? "zar").toLowerCase()
    const intentId = query["m_payment_id"] ?? fields.m_payment_id ?? ""

    return {
      payloadKey: pfPaymentId
        ? `pf:${pfPaymentId}`
        : `pf:${intentId}:${fields.item_name ?? ""}`,
      success,
      providerReference: `pf-${intentId}`,
      intentId: intentId || undefined,
      amountMinor: Math.round(amount * 100),
      currency,
      errorCode: success ? undefined : "payfast:payment_failed",
    }
  }
}

/**
 * PHP-compatible `urlencode` used by PayFast when it builds the signature
 * string. PHP encodes everything except `A-Z a-z 0-9 - _ .`, renders spaces
 * as `+`, and percent-encodes `!'()*~` (which JavaScript's
 * `encodeURIComponent` leaves intact).
 */
function payFastEncode(value: string): string {
  return encodeURIComponent(value)
    .replace(/%20/g, "+")
    .replace(
      /[!'()*~]/g,
      (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
    )
}

/**
 * PayFast signature, per PayFast's documented algorithm for the payment form
 * ("custom integration") and the ITN callback:
 *
 *   1. drop `signature` and any empty values
 *   2. build `key=urlencode(value)` pairs joined with `&`, KEEPING THE ORDER
 *      the fields appear in (PayFast's documented attribute order)
 *   3. append `&passphrase=urlencode(passphrase)` when a passphrase is set
 *   4. MD5 the resulting string (lowercase hex)
 *
 * Every step matters, and PayFast rejects the whole payment with "signature:
 * Generated signature does not match submitted signature" when one is wrong:
 * - the values are URL-ENCODED (PHP `urlencode`: spaces as `+`, uppercase
 *   percent escapes), not raw;
 * - the passphrase is appended at the END, not prepended;
 * - the pairs are in the submission order, NOT alphabetical. Alphabetical
 *   ordering belongs to PayFast's API (JSON) integration; sorting the form
 *   fields makes the live sandbox reject every payment.
 * The passphrase is optional: an account without one is signed without it.
 */
/**
 * PayFast ITN signature check, matching PayFast's documented verification
 * snippet: every posted field is hashed in the order it was posted, INCLUDING
 * empty optional fields, with the passphrase appended.
 *
 * This is not the same as `signPayFast`: we build the payment-form fields
 * ourselves, so an empty optional value is simply left out. A PayFast ITN
 * posts the whole payload it chose to send (e.g. `custom_str1=`,
 * `item_description=`, `name_first=`), and PayFast hashes that payload as
 * sent. Dropping the empty fields there produces a different MD5, so every
 * ITN is rejected with "Invalid PayFast signature" and the order is never
 * created.
 */
export function signPayFastNotification(
  params: URLSearchParams,
  passphrase?: string
): string {
  const pairs: string[] = []
  for (const [key, value] of params.entries()) {
    if (key === "signature") continue
    pairs.push(`${key}=${payFastEncode(value)}`)
  }

  const secret = passphrase ?? payFastConfigFromEnv()?.passphrase
  if (secret) {
    pairs.push(`passphrase=${payFastEncode(secret)}`)
  }

  return createHash("md5").update(pairs.join("&")).digest("hex")
}

export function signPayFast(
  fields: Record<string, string>,
  passphrase?: string
): string {
  const pairs = Object.keys(fields)
    .filter((key) => key !== "signature")
    .filter((key) => fields[key] !== undefined && fields[key] !== "")
    .map((key) => `${key}=${payFastEncode(fields[key])}`)

  const secret = passphrase ?? payFastConfigFromEnv()?.passphrase
  if (secret) {
    pairs.push(`passphrase=${payFastEncode(secret)}`)
  }

  return createHash("md5").update(pairs.join("&")).digest("hex")
}

/**
 * Constant-time comparison of two signature strings. The length check is
 * required because `timingSafeEqual` throws when the inputs differ in
 * length; it also rejects wrong-length candidates without leaking whether
 * the length or the content mismatched.
 */
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}
