# Zapier app for useClick (unofficial sample)

A Zapier app for the [useClick](https://useclick.io) link shortener, built with Zapier's own platform package. Built from the public API docs by Vivek Kumar Sulaniya. Not affiliated with useClick or Zapier, and not published in Zapier's directory.

| | Name | What it does |
|---|---|---|
| Trigger | New Link | Starts a Zap when a short link is created |
| Trigger | Link Reaches Clicks | Starts a Zap once for each link that reaches a number of clicks |
| Action | Create Link | Slug, title, domain, campaign, expiry, click limit, password, UTM tags, destinations by country |
| Action | Update Link | Changes only the fields that are filled in |
| Search | Find Link | Finds a link by its slug, with its clicks. Can create it if it is not there |

- The user connects with an API key. It is checked with `/auth/verify`.
- useClick's own message is shown when something is refused, with the plan it needs.
- At the rate limit, Zapier is told how long to wait and runs the step again.

## Try it

```
npm install
npm test
```

To use it in your own Zapier account:

```
npm install -g zapier-platform-cli
zapier login
zapier register "useClick"
zapier push
```

## What is tested

`npm test` checks the app against Zapier's schema and runs every trigger, action and search through Zapier's test runner, against a local stand-in for useClick. It has not been run with a real key or uploaded to Zapier.

Not in the docs page, so to be checked on a real account: the domain menu uses `GET /domains` and the clicks trigger reads `total_clicks`. Both come from useClick's WordPress plugin.

If the answer to Create Link is lost and the step is run again without a slug, there can be a second link. With a slug, useClick refuses the second one.

MIT licence.
