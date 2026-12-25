import { createRequire } from "node:module";
import zapier from "zapier-platform-core";

const { version } = createRequire(import.meta.url)("./package.json");
const API = process.env.USECLICK_API ?? "https://useclick.io/api/v1"; // changed only by the tests

const addKey = (request, z, { authData }) => {
  // fetch would print a key it cannot send, so it is refused here without showing it.
  if (!/^[\x21-\x7e]+$/.test(authData.api_key ?? "")) throw new z.errors.Error("The API key has a space or line break. Copy it again from useClick.", "AuthenticationError", 401);
  request.headers.Authorization = `Bearer ${authData.api_key}`;
  return request;
};

const readErrors = (response, z) => {
  if (response.status < 400 || (response.status === 404 && response.request.skipThrowForStatus)) return response;
  const { error, requiredPlan } = response.data ?? {}; // no data when the answer is not JSON
  if (response.status === 429) {
    const seconds = Number(response.getHeader("x-ratelimit-reset")) - Date.now() / 1000;
    throw new z.errors.ThrottledError("useClick's rate limit is reached", seconds > 0 ? Math.ceil(seconds) : 60); // Zapier waits and runs the step again
  }
  if (response.status === 401) throw new z.errors.Error("useClick did not accept the API key. Reconnect your account.", "AuthenticationError", 401);
  const message = error?.message ?? `useClick answered ${response.status}`;
  throw new z.errors.Error(requiredPlan ? `${message} (needs the ${requiredPlan} plan)` : message, error?.code ?? "UseClickError", response.status);
};

const links = async (z, params) => (await z.request({ url: `${API}/links`, params: { limit: 100, ...params } })).data;
const linkUrl = (slug) => `${API}/links/${encodeURIComponent(slug.trim())}`;
const sample = {
  slug: "summer-sale",
  short_url: "https://uclk.me/summer-sale",
  target_url: "https://example.com/summer-sale",
  title: "Summer Sale 2026",
  campaign: "summer",
  total_clicks: 120,
  created_at: "2026-12-01T09:30:00Z",
};
const outputFields = [
  { key: "slug", label: "Slug" },
  { key: "short_url", label: "Short URL" },
  { key: "target_url", label: "Destination URL" },
  { key: "title", label: "Title" },
  { key: "total_clicks", label: "Total Clicks", type: "integer" },
];

const title = { key: "title", label: "Title" };
const limits = [
  { key: "group_id", label: "Campaign ID", helpText: "The ID of a useClick campaign." },
  { key: "expires_at", label: "Expires At", type: "datetime", helpText: "The link stops working then. Needs the Starter plan." },
  { key: "click_limit", label: "Click Limit", type: "integer", helpText: "The link stops working after this many clicks. Needs the Starter plan." },
  { key: "password", label: "Password", type: "password", helpText: "Visitors must enter it first. Needs the Starter plan." },
];

const newLink = {
  key: "new_link",
  noun: "Link",
  display: { label: "New Link", description: "Triggers when a short link is created." },
  operation: {
    // A slug is unique in an account, so it stands in where the API gives no id.
    perform: async (z) => (await links(z, { sort: "created_desc" })).data.map((link) => ({ ...link, id: link.id ?? link.slug })),
    sample: { id: "summer-sale", ...sample },
    outputFields,
  },
};

const clicksReached = {
  key: "clicks_reached",
  noun: "Link",
  display: { label: "Link Reaches Clicks", description: "Triggers once for each link that reaches a number of clicks." },
  operation: {
    inputFields: [{ key: "clicks", label: "Clicks", type: "integer", required: true, helpText: "For example 1000." }],
    perform: async (z, { inputData }) => {
      const found = [];
      // The most clicked come first, so it stops at the first page that ends below the number.
      for (let page = 1; ; page++) {
        const { data, pagination } = await links(z, { sort: "clicks_desc", page });
        const reached = data.filter((link) => link.total_clicks >= inputData.clicks);
        found.push(...reached.map((link) => ({ ...link, id: `${link.id ?? link.slug}:${inputData.clicks}` })));
        if (!data.length || reached.length < data.length || !pagination?.has_next) return found;
      }
    },
    sample: { id: "summer-sale:100", ...sample },
    outputFields,
  },
};

const domains = {
  key: "domains",
  noun: "Domain",
  display: { label: "Domains", description: "Fills the domain menu.", hidden: true },
  operation: {
    perform: async (z) =>
      (await z.request(`${API}/domains`)).data.domains.filter((one) => !one.is_default).map(({ domain }) => ({ id: domain, domain })),
    sample: { id: "go.example.com", domain: "go.example.com" },
  },
};

const createLink = {
  key: "create_link",
  noun: "Link",
  display: { label: "Create Link", description: "Creates a short link." },
  operation: {
    inputFields: [
      { key: "target_url", label: "Destination URL", required: true, helpText: "Starts with https:// or http://." },
      { key: "slug", label: "Slug", helpText: "Lowercase letters, numbers and hyphens. Leave it empty for a random one. With a slug, running the step twice cannot make two links." },
      title,
      { key: "branded_domain", label: "Domain", dynamic: "domains.id.domain", helpText: "Leave it empty for useClick's own domain." },
      ...limits,
      ...["source", "medium", "campaign", "term", "content"].map((name) => ({ key: `utm_${name}`, label: `UTM ${name[0].toUpperCase()}${name.slice(1)}` })),
      {
        key: "geo_targets",
        label: "Destinations by Country",
        children: [
          { key: "country", label: "Country Code", helpText: "Two letters, for example DE." },
          { key: "country_url", label: "Destination URL" }, // Zapier wants every key only once
        ],
      },
    ],
    perform: async (z, { inputData: { geo_targets, ...body } }) => {
      if (geo_targets?.length) body.geo_targets = geo_targets.map((one) => ({ country: one.country?.trim().toUpperCase(), target_url: one.country_url })); // useClick matches the code exactly
      return (await z.request({ method: "POST", url: `${API}/links`, body })).data.data;
    },
    sample,
    outputFields,
  },
};

const updateLink = {
  key: "update_link",
  noun: "Link",
  display: { label: "Update Link", description: "Changes a short link. Empty fields stay as they are." },
  operation: {
    inputFields: [
      { key: "slug", label: "Slug", required: true, helpText: "The slug of the link to change." },
      { key: "target_url", label: "New Destination URL", helpText: "Needs a paid plan." },
      title,
      ...limits,
    ],
    perform: async (z, { inputData: { slug, ...body } }) => (await z.request({ method: "PUT", url: linkUrl(slug), body })).data.data,
    sample,
    outputFields,
  },
};

const findLink = {
  key: "find_link",
  noun: "Link",
  display: { label: "Find Link", description: "Finds a short link by its slug, with its clicks." },
  operation: {
    inputFields: [{ key: "slug", label: "Slug", required: true }],
    perform: async (z, { inputData }) => {
      const { status, data } = await z.request({ url: linkUrl(inputData.slug), skipThrowForStatus: true });
      return status === 404 ? [] : [data.data]; // an empty list is Zapier's "not found"
    },
    sample,
    outputFields,
  },
};

export default {
  version,
  platformVersion: zapier.version,
  flags: { throwForThrottlingEarly: false }, // Zapier only knows Retry-After, useClick sends X-RateLimit-Reset
  authentication: {
    type: "custom",
    fields: [{ key: "api_key", label: "API Key", type: "password", required: true, helpText: "Make one in useClick under Account, MCP & API Keys, Keys." }],
    test: { url: `${API}/auth/verify` },
  },
  beforeRequest: [addKey],
  afterResponse: [readErrors],
  triggers: { [newLink.key]: newLink, [clicksReached.key]: clicksReached, [domains.key]: domains },
  creates: { [createLink.key]: createLink, [updateLink.key]: updateLink },
  searches: { [findLink.key]: findLink },
  searchOrCreates: {
    find_link: {
      key: "find_link",
      display: { label: "Find or Create Link", description: "Finds a short link by its slug, or creates it." },
      search: "find_link",
      create: "create_link",
    },
  },
};
