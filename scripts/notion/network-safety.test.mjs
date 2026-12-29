import assert from "node:assert/strict"
import http from "node:http"
import test from "node:test"
import {
  createPinnedDnsLookup,
  fetchExternalWithSafetyAndRetry,
  fetchWithPinnedNodeHttp,
  readResponseWithByteCap,
  resolveAndValidateExternalUrl,
} from "./network-safety.mjs"

test("createPinnedDnsLookup returns only pre-validated IPs and fails closed on host mismatch", async () => {
  const lookup = createPinnedDnsLookup("cdn.example.com", [
    { address: "93.184.216.34", family: 4 },
    { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 },
  ])

  const single = await new Promise((resolve, reject) => {
    lookup("cdn.example.com", { family: 4 }, (err, address, family) => {
      if (err) reject(err)
      else resolve({ address, family })
    })
  })
  assert.deepEqual(single, { address: "93.184.216.34", family: 4 })

  const all = await new Promise((resolve, reject) => {
    lookup("CDN.EXAMPLE.COM", { all: true }, (err, records) => {
      if (err) reject(err)
      else resolve(records)
    })
  })
  assert.deepEqual(all, [
    { address: "93.184.216.34", family: 4 },
    { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 },
  ])

  await assert.rejects(
    () =>
      new Promise((resolve, reject) => {
        lookup("evil.example.com", {}, (err, address) => {
          if (err) reject(err)
          else resolve(address)
        })
      }),
    /Refused unexpected DNS lookup host/i
  )
})

test("fetchExternalWithSafetyAndRetry pins validated IP via undici Agent lookup against DNS rebinding TOCTOU", async () => {
  let dnsCalls = 0
  /** @type {Array<{ lookup: Function, closed: boolean }>} */
  const createdAgents = []

  class FakeUndiciAgent {
    constructor(opts) {
      this.lookup = opts?.connect?.lookup
      this.closed = false
      createdAgents.push(this)
    }

    close() {
      this.closed = true
      return Promise.resolve()
    }
  }

  let observedDispatcher = null
  const dnsLookup = async () => {
    dnsCalls += 1
    // Simulate a rebinding attacker returning a private IP on any subsequent lookup.
    if (dnsCalls === 1) return [{ address: "93.184.216.34", family: 4 }]
    return [{ address: "127.0.0.1", family: 4 }]
  }

  const { response, finalUrl } = await fetchExternalWithSafetyAndRetry(
    "https://rebind-target.example.com/photo.png",
    {
      dnsLookup,
      undiciAgentCtor: FakeUndiciAgent,
      fetchImpl: async (_url, init) => {
        observedDispatcher = init?.dispatcher
        const pinned = await new Promise((resolve, reject) => {
          observedDispatcher.lookup("rebind-target.example.com", { all: true }, (err, records) => {
            if (err) reject(err)
            else resolve(records)
          })
        })
        assert.deepEqual(pinned, [{ address: "93.184.216.34", family: 4 }])
        return new Response("ok", { status: 200 })
      },
    }
  )

  assert.equal(dnsCalls, 1)
  assert.equal(createdAgents.length, 1)
  assert.equal(createdAgents[0].closed, true)
  assert.equal(finalUrl.hostname, "rebind-target.example.com")
  assert.equal(await response.text(), "ok")
})

test("fetchExternalWithSafetyAndRetry keeps custom fetchImpl without dispatcher for test compatibility", async () => {
  let receivedDispatcher = "unset"
  const { response } = await fetchExternalWithSafetyAndRetry("https://cdn.example.com/a.png", {
    dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchImpl: async (_url, init) => {
      receivedDispatcher = init?.dispatcher
      return new Response("custom-ok", { status: 200 })
    },
  })

  assert.equal(receivedDispatcher, undefined)
  assert.equal(await response.text(), "custom-ok")
})

test("fetchWithPinnedNodeHttp connects to pinned IP, preserves Host header, and supports streaming byte cap", async (t) => {
  /** @type {string | undefined} */
  let observedHostHeader
  const server = http.createServer((req, res) => {
    observedHostHeader = req.headers.host
    if (req.url === "/redirect") {
      res.writeHead(302, { Location: "http://127.0.0.1/secret" })
      res.end()
      return
    }
    res.writeHead(200, { "Content-Type": "text/plain" })
    res.end("pinned-http-body")
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))

  const { port } = /** @type {import("node:net").AddressInfo} */ (server.address())
  const fakeDomainUrl = new URL(`http://pinned-test.example.com:${port}/asset`)
  const lookup = createPinnedDnsLookup("pinned-test.example.com", [
    { address: "127.0.0.1", family: 4 },
  ])

  const response = await fetchWithPinnedNodeHttp(fakeDomainUrl, { lookup })
  assert.equal(response.status, 200)
  assert.equal(observedHostHeader, `pinned-test.example.com:${port}`)
  const buf = await readResponseWithByteCap(response, 1024, "Test")
  assert.equal(buf.toString("utf8"), "pinned-http-body")

  const redirectRes = await fetchWithPinnedNodeHttp(
    new URL(`http://pinned-test.example.com:${port}/redirect`),
    { lookup }
  )
  assert.equal(redirectRes.status, 302)
  assert.equal(redirectRes.headers.get("location"), "http://127.0.0.1/secret")
  await redirectRes.body?.cancel?.()
})

test("resolveAndValidateExternalUrl rejects private DNS records and preserves validated IP records", async () => {
  const valid = await resolveAndValidateExternalUrl(
    "https://cdn.example.com/pic.png",
    async () => [{ address: "93.184.216.34", family: 4 }]
  )
  assert.equal(valid.url.hostname, "cdn.example.com")
  assert.deepEqual(valid.resolvedRecords, [{ address: "93.184.216.34", family: 4 }])

  await assert.rejects(
    resolveAndValidateExternalUrl(
      "https://rebind.example.com/pic.png",
      async () => [
        { address: "93.184.216.34", family: 4 },
        { address: "169.254.169.254", family: 4 },
      ]
    ),
    /private resolved IP/i
  )
})
