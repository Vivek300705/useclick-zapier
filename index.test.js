import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import test, { after, beforeEach } from "node:test";
import zapier from "zapier-platform-core";

const calls = [];
let answers = [];
const server = createServer(async (req, res) => {
  let text = "";
  for await (const part of req) text += part;
  calls.push({ method: req.method, url: req.url, key: req.headers.authorization, body: text && JSON.parse(text) });
  const [status, content, headers] = answers.shift();
  res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(content));
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
process.env.USECLICK_API = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());

const { default: App } = await import("./index.js");
const appTester = zapier.createAppTester(App);
const authData = { api_key: "uc_live_test" };
const run = (part, inputData = {}) => appTester(part.operation.perform, { authData, inputData });
const failsWith = async (promise, wanted) => {
  const error = await promise.then(() => assert.fail("no error"), (caught) => caught);
  const got = JSON.parse(error.message);
  for (const name in wanted) assert.deepEqual(got[name], wanted[name]);
  return { error, got };
};
beforeEach(() => {
  calls.length = 0;
  answers = [];
});

test("the app follows Zapier's schema", () => {
  const { validateAppDefinition } = createRequire(import.meta.url)("zapier-platform-schema/schema");
  const plain = JSON.parse(JSON.stringify(App, (_, value) => (typeof value === "function" ? "$func$2$f$" : value)));
  assert.deepEqual(validateAppDefinition(plain).errors.map(String), []);
});

test("connecting checks the key", async () => {
  answers = [[200, { data: { authenticated: true } }]];
  await appTester(App.authentication.test, { authData });
  assert.deepEqual(calls, [{ method: "GET", url: "/auth/verify", key: "Bearer uc_live_test", body: "" }]);
  answers = [[401, { error: { code: "UNAUTHORIZED", message: "Invalid or missing API key" } }]];
  await failsWith(appTester(App.authentication.test, { authData }), { code: "AuthenticationError", status: 401 });
});

test("a key that cannot be sent is refused without being shown", async () => {
  const { error } = await failsWith(appTester(App.authentication.test, { authData: { api_key: "secret\nkey" } }), { code: "AuthenticationError" });
  assert.doesNotMatch(error.message, /secret/);
  assert.equal(calls.length, 0);
});

test("New Link gives every link an id", async () => {
  answers = [[200, { data: [{ slug: "b" }, { slug: "a", id: "9" }] }]];
  assert.deepEqual((await run(App.triggers.new_link)).map((link) => link.id), ["b", "9"]);
  assert.equal(calls[0].url, "/links?limit=100&sort=created_desc");
});

test("Link Reaches Clicks reads on only while every link is above the number", async () => {
  const more = { pagination: { has_next: true } };
  answers = [
    [200, { data: [{ slug: "a", total_clicks: 900 }, { slug: "b", total_clicks: 500 }], ...more }],
    [200, { data: [{ slug: "c", total_clicks: 100 }, { slug: "d", total_clicks: 99 }], ...more }],
  ];
  assert.deepEqual((await run(App.triggers.clicks_reached, { clicks: 100 })).map((link) => link.id), ["a:100", "b:100", "c:100"]);
  assert.equal(calls.length, 2);
});

test("the domain menu leaves out the built-in one", async () => {
  answers = [[200, { domains: [{ id: "default", domain: "uclk.me", is_default: true }, { id: "7", domain: "go.example.com", is_default: false }] }]];
  assert.deepEqual(await run(App.triggers.domains), [{ id: "go.example.com", domain: "go.example.com" }]);
});

test("Create Link sends what was filled in, with country codes the way useClick reads them", async () => {
  answers = [[201, { data: { slug: "sale", short_url: "https://uclk.me/sale" } }]];
  const link = await run(App.creates.create_link, { target_url: "https://example.com", slug: "sale", click_limit: 50, geo_targets: [{ country: " de ", country_url: "https://example.de" }] });
  assert.equal(link.short_url, "https://uclk.me/sale");
  assert.deepEqual(calls[0].body, { target_url: "https://example.com", slug: "sale", click_limit: 50, geo_targets: [{ country: "DE", target_url: "https://example.de" }] });
});

test("Update Link changes only the fields that were filled in", async () => {
  answers = [[200, { data: { slug: "sale" } }]];
  await run(App.creates.update_link, { slug: "sale/1", title: "New" });
  assert.deepEqual(calls[0], { method: "PUT", url: "/links/sale%2F1", key: "Bearer uc_live_test", body: { title: "New" } });
});

test("Find Link gives an empty list for a link that is not there", async () => {
  answers = [[200, { data: { slug: "sale", total_clicks: 3 } }], [404, { error: { code: "NOT_FOUND", message: "Resource not found" } }], [500, {}]];
  assert.equal((await run(App.searches.find_link, { slug: "sale" }))[0].total_clicks, 3);
  assert.deepEqual(await run(App.searches.find_link, { slug: "none" }), []);
  await failsWith(run(App.searches.find_link, { slug: "sale" }), { status: 500 });
});

test("useClick's own message reaches the user, and a rate limit makes Zapier wait", async () => {
  const create = () => run(App.creates.create_link, { target_url: "https://example.com", slug: "sale" });
  answers = [
    [400, { error: { code: "VALIDATION_ERROR", message: "Slug already exists" } }],
    [403, { error: { code: "FEATURE_NOT_AVAILABLE", message: "Not on this plan" }, requiredPlan: "starter" }],
    [429, { error: { code: "RATE_LIMIT_EXCEEDED", message: "x" } }, { "x-ratelimit-reset": String(Math.ceil(Date.now() / 1000) + 30) }],
  ];
  await failsWith(create(), { message: "Slug already exists", code: "VALIDATION_ERROR", status: 400 });
  await failsWith(create(), { message: "Not on this plan (needs the starter plan)" });
  const { error, got } = await failsWith(create(), {});
  assert.equal(error.name, "ThrottledError");
  assert.ok(got.delay > 25 && got.delay <= 31);
});
