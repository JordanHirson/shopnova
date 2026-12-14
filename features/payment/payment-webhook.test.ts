/**
 * ShopNova - Payment webhook verification unit tests.
 *
 * Run with: node --import ./scripts/test-register.mjs --test --experimental-strip-types features/payment/payment-webhook.test.ts
 *
 * Verifies the security-critical gateway callback behavior using the
 * REAL provider adapter code (no real credentials, no network):
 * - Invalid webhook signature is rejected.
 * - Missing webhook signature is rejected.
 * - Valid webhook/payment confirmation is accepted.
 * - A failed/unpaid payment is reported as not successful.
 *
 * Provider modules use `import "server-only"`; the test-register loader
 * shims that marker package so the adapters can be imported here.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { createHmac, createHash } from "node:crypto"

// ── Stripe ─────────────────────────────────────

async function importStripe() {
  process.env.STRIPE_SECRET_KEY = "sk_test_unit"
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_unit_secret"
  return import("./stripe.ts")
}

function stripeSignature(body: string, secret: string, timestamp = "1700000000"): string {
  const signed = `${timestamp}.${body}`
  const hash = createHmac("sha256", secret).update(signed).digest("hex")
  return `t=${timestamp},v1=${hash}`
}

test("Stripe: a valid signature is accepted and the notification is returned", async () => {
  const { StripeProvider } = await importStripe()
  const provider = new StripeProvider()
  assert.equal(provider.isConfigured(), true)

  const body = JSON.stringify({
    id: "evt_test_1",
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_test_1",
        payment_status: "paid",
        amount_total: 11500,
        currency: "zar",
        metadata: { intentId: "intent-1" },
      },
    },
  })

  const notification = await provider.handleWebhook(
    body,
    { "stripe-signature": stripeSignature(body, "whsec_unit_secret") }
  )

  assert.equal(notification?.success, true)
  assert.equal(notification?.payloadKey, "evt_test_1")
  assert.equal(notification?.providerReference, "cs_test_1")
  assert.equal(notification?.intentId, "intent-1")
  assert.equal(notification?.amountMinor, 11500)
})

test("Stripe: an invalid signature is rejected", async () => {
  const { StripeProvider } = await importStripe()
  const provider = new StripeProvider()

  const body = JSON.stringify({ id: "evt_bad", type: "checkout.session.completed", data: { object: {} } })

  await assert.rejects(
    provider.handleWebhook(body, { "stripe-signature": "t=1,v1=deadbeef" }),
    /Invalid Stripe signature/
  )
})

test("Stripe: a missing signature is rejected", async () => {
  const { StripeProvider } = await importStripe()
  const provider = new StripeProvider()

  await assert.rejects(
    provider.handleWebhook("{}", {}),
    /Missing Stripe signature/
  )
})

test("Stripe: a failed payment event is reported as not successful", async () => {
  const { StripeProvider } = await importStripe()
  const provider = new StripeProvider()

  const body = JSON.stringify({
    id: "evt_test_2",
    type: "checkout.session.async_payment_failed",
    data: {
      object: {
        id: "cs_test_2",
        amount_total: 11500,
        currency: "zar",
        metadata: { intentId: "intent-2" },
      },
    },
  })

  const notification = await provider.handleWebhook(
    body,
    { "stripe-signature": stripeSignature(body, "whsec_unit_secret") }
  )

  assert.equal(notification?.success, false)
  assert.equal(notification?.errorCode, "stripe:payment_failed")
})

test("Stripe: an unhandled event type returns null (ignored, not an error)", async () => {
  const { StripeProvider } = await importStripe()
  const provider = new StripeProvider()

  const body = JSON.stringify({
    id: "evt_test_3",
    type: "product.updated",
    data: { object: {} },
  })

  const notification = await provider.handleWebhook(
    body,
    { "stripe-signature": stripeSignature(body, "whsec_unit_secret") }
  )

  assert.equal(notification, null)
})

// ── PayFast ────────────────────────────────────

async function importPayFast() {
  process.env.PAYFAST_MERCHANT_ID = "10000100"
  process.env.PAYFAST_MERCHANT_KEY = "46f0cd694581a"
  process.env.PAYFAST_PASSPHRASE = "shopnova-test-pass"
  process.env.PAYFAST_TEST_MODE = "true"
  return import("./payfast.ts")
}

test("PayFast: a valid signature is accepted and a COMPLETE payment is successful", async () => {
  const { PayFastProvider, signPayFast } = await importPayFast()
  const provider = new PayFastProvider()
  assert.equal(provider.isConfigured(), true)

  const fields: Record<string, string> = {
    m_payment_id: "intent-pf-1",
    pf_payment_id: "pf_pay_1",
    payment_status: "COMPLETE",
    amount_gross: "115.00",
    currency: "ZAR",
    item_name: "ShopNova Order SN-20260818-000001",
  }
  const signature = signPayFast(fields)
  const body = new URLSearchParams({ ...fields, signature }).toString()

  const notification = await provider.handleWebhook(body, {}, {})

  assert.equal(notification?.success, true)
  assert.equal(notification?.payloadKey, "pf:pf_pay_1")
  assert.equal(notification?.intentId, "intent-pf-1")
  assert.equal(notification?.amountMinor, 11500)
})

test("PayFast: an invalid signature is rejected", async () => {
  const { PayFastProvider } = await importPayFast()
  const provider = new PayFastProvider()

  const body = new URLSearchParams({
    m_payment_id: "intent-pf-2",
    pf_payment_id: "pf_pay_2",
    payment_status: "COMPLETE",
    amount_gross: "115.00",
    signature: "deadbeef",
  }).toString()

  await assert.rejects(provider.handleWebhook(body, {}, {}), /Invalid PayFast signature/)
})

test("PayFast: a wrong signature of the same length is rejected", async () => {
  const { PayFastProvider, signPayFast } = await importPayFast()
  const provider = new PayFastProvider()

  const fields: Record<string, string> = {
    m_payment_id: "intent-pf-5",
    pf_payment_id: "pf_pay_5",
    payment_status: "COMPLETE",
    amount_gross: "115.00",
  }
  const expected = signPayFast(fields)
  // Same length as a real MD5 hex digest (32 chars) but a wrong value,
  // exercising the timingSafeEqual branch rather than the length check.
  const last = expected[expected.length - 1]
  const wrongSignature = expected.slice(0, -1) + (last === "0" ? "1" : "0")
  const body = new URLSearchParams({ ...fields, signature: wrongSignature }).toString()

  await assert.rejects(provider.handleWebhook(body, {}, {}), /Invalid PayFast signature/)
})

test("PayFast: a missing signature is rejected", async () => {
  const { PayFastProvider } = await importPayFast()
  const provider = new PayFastProvider()

  const body = new URLSearchParams({
    m_payment_id: "intent-pf-3",
    payment_status: "COMPLETE",
  }).toString()

  await assert.rejects(provider.handleWebhook(body, {}, {}), /Missing PayFast signature/)
})

test("PayFast: an ITN keeps its empty optional fields in the signed string", async () => {
  const { PayFastProvider } = await importPayFast()
  const provider = new PayFastProvider()

  // PayFast posts (and hashes) the whole ITN payload, including empty optional
  // fields. Dropping them changes the MD5 and rejects a real ITN.
  const pairs: Array<[string, string]> = [
    ["m_payment_id", "intent-pf-9"],
    ["pf_payment_id", "pf_pay_9"],
    ["payment_status", "COMPLETE"],
    ["item_name", "ShopNova Order SN-20260818-000009"],
    ["item_description", ""],
    ["amount_gross", "115.00"],
    ["custom_str1", ""],
    ["custom_int1", ""],
    ["email_address", "test@example.com"],
    ["merchant_id", "10000100"],
  ]
  const signed =
    pairs
      .map(
        ([key, value]) =>
          `${key}=${encodeURIComponent(value).replace(/%20/g, "+")}`
      )
      .join("&") + "&passphrase=shopnova-test-pass"
  const signature = createHash("md5").update(signed).digest("hex")
  const body = new URLSearchParams([...pairs, ["signature", signature]]).toString()

  const notification = await provider.handleWebhook(body, {}, {})

  assert.equal(notification?.success, true)
  assert.equal(notification?.intentId, "intent-pf-9")
  assert.equal(notification?.amountMinor, 11500)
})

test("PayFast: a non-COMPLETE payment is reported as not successful", async () => {
  const { PayFastProvider, signPayFast } = await importPayFast()
  const provider = new PayFastProvider()

  const fields: Record<string, string> = {
    m_payment_id: "intent-pf-4",
    pf_payment_id: "pf_pay_4",
    payment_status: "FAILED",
    amount_gross: "115.00",
  }
  const signature = signPayFast(fields)
  const body = new URLSearchParams({ ...fields, signature }).toString()

  const notification = await provider.handleWebhook(body, {}, {})

  assert.equal(notification?.success, false)
  assert.equal(notification?.errorCode, "payfast:payment_failed")
})

test("PayFast: signature is stable and matches the documented MD5 over the submitted order + passphrase", async () => {
  const { signPayFast } = await importPayFast()
  const fields = {
    m_payment_id: "x",
    amount_gross: "10.00",
    payment_status: "COMPLETE",
  }
  // PayFast hashes the pairs in the order they are submitted. Sorting them
  // alphabetically is the API rule, not the payment-form rule, and the live
  // sandbox rejects a sorted form with "Generated signature does not match
  // submitted signature".
  const expected = createHash("md5")
    .update("m_payment_id=x&amount_gross=10.00&payment_status=COMPLETE&passphrase=shopnova-test-pass")
    .digest("hex")
  assert.equal(signPayFast(fields), expected)
})

test("PayFast: signature values are URL-encoded the way PayFast encodes them", async () => {
  const { signPayFast } = await importPayFast()

  // PayFast hashes `key=urlencode(value)` pairs. A URL with `://?&=` and a
  // space must therefore hash its encoded form (space -> `+`), not the raw
  // value; hashing raw values is what made PayFast reject every payment.
  const fields = { return_url: "https://example.com/a b?x=1&y=2" }
  const expected = createHash("md5")
    .update(
      "return_url=https%3A%2F%2Fexample.com%2Fa+b%3Fx%3D1%26y%3D2&passphrase=shopnova-test-pass"
    )
    .digest("hex")

  assert.equal(signPayFast(fields), expected)
})

test("PayFast: empty field values are skipped in the signature", async () => {
  const { signPayFast } = await importPayFast()

  assert.equal(
    signPayFast({ m_payment_id: "x", amount_gross: "10.00", custom_str1: "" }),
    signPayFast({ m_payment_id: "x", amount_gross: "10.00" })
  )
})

test("PayFast: the passphrase is optional for accounts that do not set one", async () => {
  const { payFastConfigFromEnv, signPayFast } = await importPayFast()

  const config = payFastConfigFromEnv({
    PAYFAST_MERCHANT_ID: "10000100",
    PAYFAST_MERCHANT_KEY: "46f0cd694581a",
    PAYFAST_TEST_MODE: "true",
  })
  assert.equal(config?.passphrase, "")

  const fields = { m_payment_id: "x", amount_gross: "10.00" }
  const expected = createHash("md5")
    .update("m_payment_id=x&amount_gross=10.00")
    .digest("hex")
  assert.equal(signPayFast(fields, ""), expected)
})

test("PayFast: environment values are trimmed so CRLF-laden values still select the sandbox", async () => {
  const { payFastConfigFromEnv } = await importPayFast()

  const config = payFastConfigFromEnv({
    PAYFAST_MERCHANT_ID: " 10000100\r\n",
    PAYFAST_MERCHANT_KEY: "46f0cd694581a \r\n",
    PAYFAST_PASSPHRASE: "shopnova-test-pass\r\n",
    PAYFAST_TEST_MODE: " TRUE\r\n",
  })

  assert.deepEqual(config, {
    merchantId: "10000100",
    merchantKey: "46f0cd694581a",
    passphrase: "shopnova-test-pass",
    testMode: true,
  })
})

test("PayFast: a whitespace-only merchant id is treated as unconfigured", async () => {
  const { payFastConfigFromEnv } = await importPayFast()

  assert.equal(
    payFastConfigFromEnv({
      PAYFAST_MERCHANT_ID: "   ",
      PAYFAST_MERCHANT_KEY: "46f0cd694581a",
      PAYFAST_PASSPHRASE: "shopnova-test-pass",
      PAYFAST_TEST_MODE: "true",
    }),
    null
  )
})

test("PayFast: sandbox mode uses the PayFast sandbox endpoint and production mode the live endpoint", async () => {
  const { payFastFormUrl, useLocalPayFastSimulation } = await import(
    "./payment-logic.ts"
  )

  assert.equal(
    payFastFormUrl(true),
    "https://sandbox.payfast.co.za/eng/process"
  )
  assert.equal(
    payFastFormUrl(false),
    "https://www.payfast.co.za/eng/process"
  )

  // A deployed build (production) can never use the gated local simulation
  // page, so sandbox mode there must reach the real PayFast sandbox.
  assert.equal(useLocalPayFastSimulation("production", true), false)
  assert.equal(useLocalPayFastSimulation("development", true), true)
  assert.equal(useLocalPayFastSimulation(undefined, true), true)
  assert.equal(useLocalPayFastSimulation("production", false), false)
  assert.equal(useLocalPayFastSimulation("development", false), false)
})

test("PayFast: local development redirects sandbox intents to the built-in simulation page", async () => {
  const { PayFastProvider } = await importPayFast()
  const provider = new PayFastProvider()

  const session = await provider.createSession({
    orderNumber: "SN-20260818-000002",
    amountCents: 11500,
    currency: "zar",
    customerEmail: "test@example.com",
    successUrl: "http://localhost:3000/checkout/success",
    cancelUrl: "http://localhost:3000/checkout?canceled=1",
    notifyUrl: "http://localhost:3000/api/webhooks/payfast",
    metadata: { intentId: "intent-pf-7", provider: "payfast" },
  })

  assert.equal(session.redirectUrl, "/checkout/test-pay?intentId=intent-pf-7")
})

test("PayFast: the sandbox form is signed in PayFast's documented field order", async () => {
  const { PayFastProvider } = await importPayFast()
  const provider = new PayFastProvider()

  // A deployed build never uses the local simulation page, so production +
  // sandbox mode returns the real sandbox URL with the signed form fields.
  const previousNodeEnv = process.env.NODE_ENV
  Object.assign(process.env, { NODE_ENV: "production" })
  try {
    const session = await provider.createSession({
      orderNumber: "SN-20260818-000003",
      amountCents: 11500,
      currency: "zar",
      customerEmail: "test@example.com",
      successUrl: "https://shopnova.example/checkout/success",
      cancelUrl: "https://shopnova.example/checkout?canceled=1",
      notifyUrl: "https://shopnova.example/api/webhooks/payfast",
      metadata: { intentId: "intent-pf-8", provider: "payfast" },
    })

    const url = new URL(session.redirectUrl)
    assert.equal(url.origin + url.pathname, "https://sandbox.payfast.co.za/eng/process")
    const keys = [...url.searchParams.keys()]
    assert.deepEqual(keys, [
      "merchant_id",
      "merchant_key",
      "return_url",
      "cancel_url",
      "notify_url",
      "email_address",
      "m_payment_id",
      "amount",
      "item_name",
      "signature",
    ])

    // The submitted signature must be the MD5 of exactly those pairs, in that
    // order, URL-encoded, with the passphrase appended.
    const signed = keys
      .filter((key) => key !== "signature")
      .map(
        (key) =>
          `${key}=${encodeURIComponent(url.searchParams.get(key) ?? "").replace(/%20/g, "+")}`
      )
      .join("&")
    const expected = createHash("md5")
      .update(`${signed}&passphrase=shopnova-test-pass`)
      .digest("hex")
    assert.equal(url.searchParams.get("signature"), expected)
  } finally {
    Object.assign(process.env, { NODE_ENV: previousNodeEnv })
  }
})

// ── Test gateway ───────────────────────────────

async function importTestProvider() {
  process.env.TEST_PAYMENT_SECRET = "test-unit-secret"
  return import("./test.ts")
}

function testSignature(body: string, secret: string): string {
  return createHmac("sha256", secret).update(body).digest("hex")
}

test("Test gateway: a valid signature is accepted and a success notification is returned", async () => {
  const { TestProvider } = await importTestProvider()
  const provider = new TestProvider()
  assert.equal(provider.isConfigured(), true)

  const body = JSON.stringify({
    intentId: "intent-test-1",
    success: true,
    amountMinor: 11500,
    currency: "zar",
    eventId: "evt-test-1",
  })

  const notification = await provider.handleWebhook(
    body,
    { "x-test-signature": testSignature(body, "test-unit-secret") }
  )

  assert.equal(notification?.success, true)
  assert.equal(notification?.payloadKey, "evt-test-1")
  assert.equal(notification?.intentId, "intent-test-1")
  assert.equal(notification?.amountMinor, 11500)
})

test("Test gateway: an invalid signature is rejected", async () => {
  const { TestProvider } = await importTestProvider()
  const provider = new TestProvider()

  await assert.rejects(
    provider.handleWebhook("{}", { "x-test-signature": "deadbeef" }),
    /Invalid test payment signature/
  )
})

test("Test gateway: a missing signature is rejected", async () => {
  const { TestProvider } = await importTestProvider()
  const provider = new TestProvider()

  await assert.rejects(provider.handleWebhook("{}", {}), /Missing test payment signature/)
})

test("Test gateway: a failed payment is reported as not successful", async () => {
  const { TestProvider } = await importTestProvider()
  const provider = new TestProvider()

  const body = JSON.stringify({
    intentId: "intent-test-2",
    success: false,
    amountMinor: 11500,
    currency: "zar",
    eventId: "evt-test-2",
  })

  const notification = await provider.handleWebhook(
    body,
    { "x-test-signature": testSignature(body, "test-unit-secret") }
  )

  assert.equal(notification?.success, false)
  assert.equal(notification?.errorCode, "declined")
})
