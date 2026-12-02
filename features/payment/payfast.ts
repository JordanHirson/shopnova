/**
 * ShopNova - PayFast payment provider adapter.
 *
 * Uses the hosted PayFast payment form (iframe/redirect) so raw card data
 * never touches ShopNova servers. Server-to-server ITN (Instant
 * Transaction Notification) callbacks are signature-verified with MD5
 * over the sorted POST fields + passphrase.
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
  const passphrase = env.PAYFAST_PASSPHRASE?.trim()
  if (!merchantId || !merchantKey || !passphrase) return null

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
    const fields: Record<string, string> = {
      merchant_id: config.merchantId,
      merchant_key: config.merchantKey,
      return_url: input.successUrl,
      cancel_url: input.cancelUrl,
      notify_url: input.notifyUrl,
      m_payment_id: input.metadata.intentId,
      amount: (input.amountCents / 100).toFixed(2),
      item_name: `ShopNova Order ${input.orderNumber}`,
      email_address: input.customerEmail,
    }

    fields.signature = signPayFast(fields, config.passphrase)

    // Local development keeps the built-in simulation page so the demo can
    // complete the PayFast ITN flow without the external sandbox. A deployed
    // build can never use that page (it is gated off in production), so
    // sandbox mode there redirects to the real PayFast SANDBOX endpoint.
    // Live credentials always go to the production endpoint.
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
    const expected = signPayFast(fields, config.passphrase)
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
 * PayFast signature: MD5 of `field=value` pairs of all POST fields except
 * `signature`, joined with `&`, with the passphrase prepended.
 *
 *   md5(passphrase=...&param=value&...)  (sorted by key)
 */
export function signPayFast(
  fields: Record<string, string>,
  passphrase?: string
): string {
  const sorted = Object.keys(fields)
    .filter((k) => k !== "signature")
    .sort()
    .map((k) => `${k}=${fields[k]}`)

  const secret = passphrase ?? payFastConfigFromEnv()?.passphrase
  if (secret) {
    sorted.unshift(`passphrase=${secret}`)
  }

  return createHash("md5").update(sorted.join("&")).digest("hex")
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
